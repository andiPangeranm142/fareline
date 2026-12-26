//! FareLine fare vault.
//!
//! A passenger locks SEP-41 tokens (the demo uses the Circle USDC SAC on
//! testnet; any SEP-41 token uses the same interface) and registers a device ed25519
//! public key plus spending caps. The device then signs fare slips offline.
//! A gate verifies a slip locally, stores it, and later settles a batch here.
//! Settlement re-verifies every signature on chain, enforces route fare,
//! zone, caps and expiry, burns a per-pass nonce nullifier so a slip can
//! never settle twice, and pays the gate through its registered muxed
//! destination (an M... account address or a W... contract address, CAP-84).
//!
//! Honest boundary: offline double-spend across two gates that never talk to
//! each other cannot be prevented by cryptography alone. The guarantee is
//! locked funds plus per-slip and total caps, first settlement wins, and the
//! maximum loss for an operator that accepts slips beyond the locked balance
//! is bounded by the caps it chose to honour. See docs/limits.md.

#![no_std]
extern crate alloc;

use alloc::format;
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Bytes,
    BytesN, Env, MuxedAddress, Vec,
};

pub const MAX_BATCH: u32 = 32;
/// Slips may settle up to 7 days after their presentation expiry, so a gate
/// that was offline for a weekend can still collect. The slip itself must
/// have been presented before its expiry; the gate enforces that locally.
pub const SETTLE_GRACE_SECONDS: u64 = 7 * 24 * 60 * 60;
pub const MAX_PASS_SECONDS: u64 = 90 * 24 * 60 * 60;
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND_TO: u32 = 500_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    Paused = 1,
    InvalidAmount = 2,
    InvalidCap = 3,
    InvalidExpiry = 4,
    PassNotFound = 5,
    PassClosed = 6,
    RouteNotFound = 7,
    RouteExists = 8,
    RouteInactive = 9,
    GateNotFound = 10,
    GateExists = 11,
    FareMismatch = 12,
    ZoneMismatch = 13,
    CapExceeded = 14,
    SlipExpired = 15,
    NullifierUsed = 16,
    WrongPayout = 17,
    MixedGates = 18,
    BatchEmpty = 19,
    BatchTooLarge = 20,
    RefundTooEarly = 21,
    NotCreator = 22,
    Overflow = 23,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pass {
    pub passenger: Address,
    pub device_pubkey: BytesN<32>,
    pub locked: i128,
    pub settled: i128,
    pub refunded: i128,
    pub cap_per_slip: i128,
    pub total_cap: i128,
    pub expiry: u64,
    pub closed: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Route {
    pub creator: Address,
    pub fare: i128,
    pub zone: u32,
    pub active: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Gate {
    pub owner: Address,
    /// Base address of the muxed payout destination. Stored separately from
    /// the mux id because muxed addresses may not be storage keys.
    pub payout: Address,
    pub mux_id: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Slip {
    pub pass_id: u64,
    pub route_id: u32,
    pub gate_id: u32,
    pub zone: u32,
    pub amount: i128,
    pub nonce: u64,
    pub expiry: u64,
    pub signature: BytesN<64>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Totals {
    pub amount: i128,
    pub count: u32,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Admin,
    Token,
    Paused,
    NextPassId,
    Pass(u64),
    Route(u32),
    Gate(u32),
    Nullifier(u64, u64),
    GateRoute(u32, u32),
}

/// Canonical slip message. The web app builds the exact same string and the
/// device key signs its UTF-8 bytes. Changing any field breaks the signature.
pub fn slip_message(env: &Env, slip: &Slip) -> Bytes {
    let text = format!(
        "FARELINE1|{}|{}|{}|{}|{}|{}|{}",
        slip.pass_id, slip.route_id, slip.gate_id, slip.zone, slip.amount, slip.nonce,
        slip.expiry
    );
    Bytes::from_slice(env, text.as_bytes())
}


#[contractevent]
pub struct Paused { pub paused: bool }
#[contractevent]
pub struct RouteRegistered { #[topic] pub route_id: u32, pub fare: i128, pub zone: u32 }
#[contractevent]
pub struct GateRegistered { #[topic] pub gate_id: u32, pub mux_id: u64 }
#[contractevent]
pub struct PassOpened { #[topic] pub pass_id: u64, pub amount: i128 }
#[contractevent]
pub struct PassToppedUp { #[topic] pub pass_id: u64, pub amount: i128 }
#[contractevent]
pub struct SlipSettled { #[topic] pub gate_id: u32, #[topic] pub route_id: u32, pub pass_id: u64, pub nonce: u64, pub amount: i128 }
#[contractevent]
pub struct BatchSettled { #[topic] pub gate_id: u32, pub total: i128 }
#[contractevent]
pub struct PassRefunded { #[topic] pub pass_id: u64, pub amount: i128 }

#[contract]
pub struct FareVault;

#[contractimpl]
impl FareVault {
    pub fn __constructor(env: Env, admin: Address, token: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::Paused, &false);
        env.storage().instance().set(&DataKey::NextPassId, &1u64);
        extend_instance(&env);
    }

    /// Pause only stops new passes. Settlement and refunds always stay open
    /// so locked passenger funds and earned gate fares can never be trapped
    /// by the admin key.
    pub fn set_paused(env: Env, paused: bool) -> Result<(), Error> {
        admin(&env).require_auth();
        env.storage().instance().set(&DataKey::Paused, &paused);
        Paused { paused }.publish(&env);
        Ok(())
    }

    pub fn register_route(
        env: Env,
        creator: Address,
        route_id: u32,
        fare: i128,
        zone: u32,
    ) -> Result<(), Error> {
        creator.require_auth();
        if fare <= 0 {
            return Err(Error::InvalidAmount);
        }
        let key = DataKey::Route(route_id);
        if env.storage().persistent().has(&key) {
            return Err(Error::RouteExists);
        }
        // Fare and zone are immutable once registered. A price change is a
        // new route id, so a slip signed against an old fare can never be
        // repriced under the passenger or the gate.
        env.storage().persistent().set(
            &key,
            &Route { creator, fare, zone, active: true },
        );
        extend_persistent(&env, &key);
        RouteRegistered { route_id, fare, zone }.publish(&env);
        Ok(())
    }

    pub fn set_route_active(
        env: Env,
        creator: Address,
        route_id: u32,
        active: bool,
    ) -> Result<(), Error> {
        creator.require_auth();
        let key = DataKey::Route(route_id);
        let mut route: Route = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::RouteNotFound)?;
        if route.creator != creator {
            return Err(Error::NotCreator);
        }
        route.active = active;
        env.storage().persistent().set(&key, &route);
        extend_persistent(&env, &key);
        Ok(())
    }

    pub fn register_gate(
        env: Env,
        owner: Address,
        gate_id: u32,
        payout: Address,
        mux_id: u64,
    ) -> Result<(), Error> {
        owner.require_auth();
        let key = DataKey::Gate(gate_id);
        if env.storage().persistent().has(&key) {
            return Err(Error::GateExists);
        }
        // Payout is immutable. Slips bind the gate id, so allowing the payout
        // to move after slips were accepted offline would let a compromised
        // owner key redirect fares that gates already earned. A new payout
        // destination means a new gate id.
        env.storage()
            .persistent()
            .set(&key, &Gate { owner, payout, mux_id });
        extend_persistent(&env, &key);
        GateRegistered { gate_id, mux_id }.publish(&env);
        Ok(())
    }

    /// Lock funds and authorise one device key with caps. Returns pass id.
    pub fn open_pass(
        env: Env,
        passenger: Address,
        device_pubkey: BytesN<32>,
        amount: i128,
        cap_per_slip: i128,
        total_cap: i128,
        expiry: u64,
    ) -> Result<u64, Error> {
        passenger.require_auth();
        if env.storage().instance().get(&DataKey::Paused).unwrap_or(false) {
            return Err(Error::Paused);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if cap_per_slip <= 0 || total_cap < cap_per_slip || total_cap > amount {
            return Err(Error::InvalidCap);
        }
        let now = env.ledger().timestamp();
        if expiry <= now || expiry > now + MAX_PASS_SECONDS {
            return Err(Error::InvalidExpiry);
        }
        let token_id: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        token::Client::new(&env, &token_id).transfer(
            &passenger,
            &env.current_contract_address(),
            &amount,
        );
        let pass_id: u64 = env.storage().instance().get(&DataKey::NextPassId).unwrap();
        env.storage()
            .instance()
            .set(&DataKey::NextPassId, &(pass_id + 1));
        let key = DataKey::Pass(pass_id);
        env.storage().persistent().set(
            &key,
            &Pass {
                passenger,
                device_pubkey,
                locked: amount,
                settled: 0,
                refunded: 0,
                cap_per_slip,
                total_cap,
                expiry,
                closed: false,
            },
        );
        extend_persistent(&env, &key);
        extend_instance(&env);
        PassOpened { pass_id, amount }.publish(&env);
        Ok(pass_id)
    }

    /// Add locked funds. The total cap rises by the same amount because the
    /// passenger, who signs this call, is the only party the cap protects
    /// from a stolen device key, and they are choosing to raise it.
    pub fn top_up(env: Env, pass_id: u64, amount: i128) -> Result<i128, Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let key = DataKey::Pass(pass_id);
        let mut pass: Pass = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::PassNotFound)?;
        pass.passenger.require_auth();
        if pass.closed {
            return Err(Error::PassClosed);
        }
        if env.ledger().timestamp() >= pass.expiry {
            return Err(Error::InvalidExpiry);
        }
        let token_id: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        token::Client::new(&env, &token_id).transfer(
            &pass.passenger,
            &env.current_contract_address(),
            &amount,
        );
        pass.locked = pass.locked.checked_add(amount).ok_or(Error::Overflow)?;
        pass.total_cap = pass.total_cap.checked_add(amount).ok_or(Error::Overflow)?;
        let locked = pass.locked;
        env.storage().persistent().set(&key, &pass);
        extend_persistent(&env, &key);
        PassToppedUp { pass_id, amount }.publish(&env);
        Ok(locked)
    }

    /// Settle one gate batch. Anyone may submit: funds can only go to the
    /// gate payout registered on chain, so the submitter cannot divert them.
    /// The batch is atomic. One bad slip rejects the whole batch and consumes
    /// no nullifiers, so the gate can drop the bad slip and resubmit.
    pub fn settle_batch(env: Env, payout: MuxedAddress, slips: Vec<Slip>) -> Result<i128, Error> {
        if slips.is_empty() {
            return Err(Error::BatchEmpty);
        }
        if slips.len() > MAX_BATCH {
            return Err(Error::BatchTooLarge);
        }
        let now = env.ledger().timestamp();
        let gate_id = slips.get(0).unwrap().gate_id;
        let gate: Gate = env
            .storage()
            .persistent()
            .get(&DataKey::Gate(gate_id))
            .ok_or(Error::GateNotFound)?;
        if payout.address() != gate.payout || payout.id() != Some(gate.mux_id) {
            return Err(Error::WrongPayout);
        }

        let mut total: i128 = 0;
        for slip in slips.iter() {
            if slip.gate_id != gate_id {
                return Err(Error::MixedGates);
            }
            let route: Route = env
                .storage()
                .persistent()
                .get(&DataKey::Route(slip.route_id))
                .ok_or(Error::RouteNotFound)?;
            if !route.active {
                return Err(Error::RouteInactive);
            }
            if slip.amount != route.fare {
                return Err(Error::FareMismatch);
            }
            if slip.zone != route.zone {
                return Err(Error::ZoneMismatch);
            }
            let pass_key = DataKey::Pass(slip.pass_id);
            let mut pass: Pass = env
                .storage()
                .persistent()
                .get(&pass_key)
                .ok_or(Error::PassNotFound)?;
            if pass.closed {
                return Err(Error::PassClosed);
            }
            if slip.expiry > pass.expiry || now > slip.expiry + SETTLE_GRACE_SECONDS {
                return Err(Error::SlipExpired);
            }
            if slip.amount > pass.cap_per_slip {
                return Err(Error::CapExceeded);
            }
            let new_settled = pass
                .settled
                .checked_add(slip.amount)
                .ok_or(Error::Overflow)?;
            if new_settled > pass.total_cap || new_settled > pass.locked {
                return Err(Error::CapExceeded);
            }
            let nullifier = DataKey::Nullifier(slip.pass_id, slip.nonce);
            if env.storage().persistent().has(&nullifier) {
                return Err(Error::NullifierUsed);
            }
            // Panics on an invalid signature, which aborts the whole batch.
            // The gate verifies offline before queueing, so a bad signature
            // here means tampering or a bug, and failing closed is correct.
            env.crypto().ed25519_verify(
                &pass.device_pubkey,
                &slip_message(&env, &slip),
                &slip.signature,
            );
            // Effects before the payout transfer below.
            env.storage().persistent().set(&nullifier, &true);
            extend_persistent(&env, &nullifier);
            pass.settled = new_settled;
            env.storage().persistent().set(&pass_key, &pass);
            extend_persistent(&env, &pass_key);

            let totals_key = DataKey::GateRoute(gate_id, slip.route_id);
            let mut totals: Totals = env
                .storage()
                .persistent()
                .get(&totals_key)
                .unwrap_or(Totals { amount: 0, count: 0 });
            totals.amount = totals
                .amount
                .checked_add(slip.amount)
                .ok_or(Error::Overflow)?;
            totals.count += 1;
            env.storage().persistent().set(&totals_key, &totals);
            extend_persistent(&env, &totals_key);

            total = total.checked_add(slip.amount).ok_or(Error::Overflow)?;
            SlipSettled { gate_id, route_id: slip.route_id, pass_id: slip.pass_id, nonce: slip.nonce, amount: slip.amount }.publish(&env);
        }

        let token_id: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        token::Client::new(&env, &token_id).transfer(
            &env.current_contract_address(),
            &payout,
            &total,
        );
        extend_instance(&env);
        BatchSettled { gate_id, total }.publish(&env);
        Ok(total)
    }

    /// Refund whatever was locked but never settled, after pass expiry.
    /// There is no early refund: gates may be holding unsettled slips that
    /// were accepted offline in good faith, and the locked balance is their
    /// guarantee until the pass expires.
    pub fn refund(env: Env, pass_id: u64) -> Result<i128, Error> {
        let key = DataKey::Pass(pass_id);
        let mut pass: Pass = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::PassNotFound)?;
        pass.passenger.require_auth();
        if pass.closed {
            return Err(Error::PassClosed);
        }
        if env.ledger().timestamp() < pass.expiry {
            return Err(Error::RefundTooEarly);
        }
        let remaining = pass.locked - pass.settled - pass.refunded;
        pass.refunded += remaining;
        pass.closed = true;
        let passenger = pass.passenger.clone();
        env.storage().persistent().set(&key, &pass);
        extend_persistent(&env, &key);
        if remaining > 0 {
            let token_id: Address = env.storage().instance().get(&DataKey::Token).unwrap();
            token::Client::new(&env, &token_id).transfer(
                &env.current_contract_address(),
                &passenger,
                &remaining,
            );
        }
        PassRefunded { pass_id, amount: remaining }.publish(&env);
        Ok(remaining)
    }

    pub fn get_pass(env: Env, pass_id: u64) -> Option<Pass> {
        env.storage().persistent().get(&DataKey::Pass(pass_id))
    }

    pub fn get_route(env: Env, route_id: u32) -> Option<Route> {
        env.storage().persistent().get(&DataKey::Route(route_id))
    }

    pub fn get_gate(env: Env, gate_id: u32) -> Option<Gate> {
        env.storage().persistent().get(&DataKey::Gate(gate_id))
    }

    pub fn gate_route_totals(env: Env, gate_id: u32, route_id: u32) -> Totals {
        env.storage()
            .persistent()
            .get(&DataKey::GateRoute(gate_id, route_id))
            .unwrap_or(Totals { amount: 0, count: 0 })
    }

    pub fn nullifier_used(env: Env, pass_id: u64, nonce: u64) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::Nullifier(pass_id, nonce))
    }

    pub fn token(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Token).unwrap()
    }

    pub fn is_paused(env: Env) -> bool {
        env.storage().instance().get(&DataKey::Paused).unwrap_or(false)
    }
}

fn admin(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Admin).unwrap()
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn extend_persistent(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

#[cfg(test)]
mod test;
