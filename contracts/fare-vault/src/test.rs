use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::{token, Address, BytesN, Env, MuxedAddress, Vec};

const FARE: i128 = 5_000_000; // 0.5 token, 7 decimals
const NOW: u64 = 1_800_000_000;
// W... muxed contract address from the protocol 30 spike: base contract
// CBFJFWHIXGAO73UMD3B6XWVK43LHQSWCKZH3AE5JFWBFMN22KFQIW4GP, mux id 420.
const PAYOUT_W: &str = "WBFJFWHIXGAO73UMD3B6XWVK43LHQSWCKZH3AE5JFWBFMN22KFQIWAAAAAAAAAABUQBAK";
const PAYOUT_BASE: &str = "CBFJFWHIXGAO73UMD3B6XWVK43LHQSWCKZH3AE5JFWBFMN22KFQIW4GP";

struct Fixture {
    env: Env,
    client: FareVaultClient<'static>,
    token_id: Address,
    admin: Address,
    passenger: Address,
    operator: Address,
    device: SigningKey,
    pass_id: u64,
    pass_expiry: u64,
}

fn fixture() -> Fixture {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);
    let admin = Address::generate(&env);
    let passenger = Address::generate(&env);
    let operator = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let token_id = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();
    token::StellarAssetClient::new(&env, &token_id).mint(&passenger, &1_000_000_000);
    let vault_id = env.register(FareVault, (admin.clone(), token_id.clone()));
    let client = FareVaultClient::new(&env, &vault_id);
    client.register_route(&operator, &1, &FARE, &1);
    client.register_route(&operator, &2, &(FARE * 4), &2);
    let payout_base = Address::from_str(&env, PAYOUT_BASE);
    client.register_gate(&operator, &101, &payout_base, &420);
    let device = SigningKey::from_bytes(&[7u8; 32]);
    let pubkey = BytesN::from_array(&env, &device.verifying_key().to_bytes());
    let pass_expiry = NOW + 7 * 24 * 60 * 60;
    let pass_id = client.open_pass(
        &passenger,
        &pubkey,
        &50_000_000, // lock 5.0
        &20_000_000, // cap per slip 2.0
        &50_000_000, // total cap 5.0
        &pass_expiry,
    );
    Fixture {
        env,
        client,
        token_id,
        admin,
        passenger,
        operator,
        device,
        pass_id,
        pass_expiry,
    }
}

impl Fixture {
    fn slip(&self, route_id: u32, zone: u32, amount: i128, nonce: u64, expiry: u64) -> Slip {
        self.signed(route_id, 101, zone, amount, nonce, expiry, &self.device)
    }
    fn signed(
        &self,
        route_id: u32,
        gate_id: u32,
        zone: u32,
        amount: i128,
        nonce: u64,
        expiry: u64,
        key: &SigningKey,
    ) -> Slip {
        let message = alloc::format!(
            "FARELINE1|{}|{}|{}|{}|{}|{}|{}",
            self.pass_id, route_id, gate_id, zone, amount, nonce, expiry
        );
        let signature = key.sign(message.as_bytes());
        Slip {
            pass_id: self.pass_id,
            route_id,
            gate_id,
            zone,
            amount,
            nonce,
            expiry,
            signature: BytesN::from_array(&self.env, &signature.to_bytes()),
        }
    }
    fn payout(&self) -> MuxedAddress {
        MuxedAddress::from_str(&self.env, PAYOUT_W)
    }
    fn batch(&self, slips: &[Slip]) -> Vec<Slip> {
        let mut v = Vec::new(&self.env);
        for s in slips {
            v.push_back(s.clone());
        }
        v
    }
    fn balance(&self, who: &Address) -> i128 {
        token::Client::new(&self.env, &self.token_id).balance(who)
    }
}

#[test]
fn happy_path_batch_settles_to_muxed_contract_and_reconciles() {
    let f = fixture();
    let s1 = f.slip(1, 1, FARE, 1, NOW + 3600);
    let s2 = f.slip(1, 1, FARE, 2, NOW + 3600);
    let total = f.client.settle_batch(&f.payout(), &f.batch(&[s1, s2]));
    assert_eq!(total, FARE * 2);
    let payout_base = Address::from_str(&f.env, PAYOUT_BASE);
    assert_eq!(f.balance(&payout_base), FARE * 2);
    let totals = f.client.gate_route_totals(&101, &1);
    assert_eq!(totals.amount, FARE * 2);
    assert_eq!(totals.count, 2);
    let pass = f.client.get_pass(&f.pass_id).unwrap();
    assert_eq!(pass.settled, FARE * 2);
    assert!(f.client.nullifier_used(&f.pass_id, &1));
}

#[test]
fn replay_same_slip_is_rejected() {
    let f = fixture();
    let s = f.slip(1, 1, FARE, 1, NOW + 3600);
    f.client.settle_batch(&f.payout(), &f.batch(&[s.clone()]));
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[s]))
        .is_err());
}

#[test]
fn same_nonce_different_slip_is_rejected() {
    let f = fixture();
    let s1 = f.slip(1, 1, FARE, 9, NOW + 3600);
    let s2 = f.slip(2, 2, FARE * 4, 9, NOW + 3600);
    f.client.settle_batch(&f.payout(), &f.batch(&[s1]));
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[s2]))
        .is_err());
}

#[test]
fn duplicate_inside_one_batch_rejects_whole_batch_atomically() {
    let f = fixture();
    let s = f.slip(1, 1, FARE, 3, NOW + 3600);
    let good = f.slip(1, 1, FARE, 4, NOW + 3600);
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[good.clone(), s.clone(), s]))
        .is_err());
    // Atomic: the good slip in the failed batch consumed no nullifier and
    // can still settle on its own.
    assert!(!f.client.nullifier_used(&f.pass_id, &4));
    assert_eq!(
        f.client.settle_batch(&f.payout(), &f.batch(&[good])),
        FARE
    );
}

#[test]
fn forged_signature_is_rejected() {
    let f = fixture();
    let attacker = SigningKey::from_bytes(&[9u8; 32]);
    let s = f.signed(1, 101, 1, FARE, 1, NOW + 3600, &attacker);
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[s]))
        .is_err());
}

#[test]
fn tampered_amount_breaks_signature_and_fare_check() {
    let f = fixture();
    let mut s = f.slip(1, 1, FARE, 1, NOW + 3600);
    s.amount = FARE * 2;
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[s]))
        .is_err());
}

#[test]
fn tampered_gate_and_route_are_rejected() {
    let f = fixture();
    let mut s = f.slip(1, 1, FARE, 1, NOW + 3600);
    s.route_id = 2;
    s.zone = 2;
    s.amount = FARE * 4;
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[s]))
        .is_err());
}

#[test]
fn wrong_payout_mux_id_is_rejected() {
    let f = fixture();
    let s = f.slip(1, 1, FARE, 1, NOW + 3600);
    let plain: MuxedAddress = Address::from_str(&f.env, PAYOUT_BASE).into();
    assert!(f
        .client
        .try_settle_batch(&plain, &f.batch(&[s.clone()]))
        .is_err());
    let stranger: MuxedAddress = f.admin.clone().into();
    assert!(f
        .client
        .try_settle_batch(&stranger, &f.batch(&[s]))
        .is_err());
}

#[test]
fn cap_per_slip_is_enforced() {
    let f = fixture();
    // Route 2 fare is 2.0 which equals the cap and settles. A route priced
    // above the cap must not settle even with a valid signature.
    f.client.register_route(&f.operator, &3, &30_000_000, &3);
    let s = f.slip(3, 3, 30_000_000, 1, NOW + 3600);
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[s]))
        .is_err());
}

#[test]
fn total_cap_bounds_offline_double_spend() {
    let f = fixture();
    // Ten valid slips of 0.5 reach the 5.0 total cap. The eleventh, even
    // with a perfect signature, cannot settle. This is the locked-funds
    // bound that makes offline acceptance safe to price.
    for nonce in 1..=10u64 {
        let s = f.slip(1, 1, FARE, nonce, NOW + 3600);
        f.client.settle_batch(&f.payout(), &f.batch(&[s]));
    }
    let extra = f.slip(1, 1, FARE, 11, NOW + 3600);
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[extra]))
        .is_err());
}

#[test]
fn expired_slip_settles_within_grace_but_not_after() {
    let f = fixture();
    let s = f.slip(1, 1, FARE, 1, NOW + 3600);
    f.env.ledger().set_timestamp(NOW + 3 * 24 * 60 * 60);
    assert_eq!(f.client.settle_batch(&f.payout(), &f.batch(&[s])), FARE);
    let late = f.slip(1, 1, FARE, 2, NOW + 3600);
    f.env
        .ledger()
        .set_timestamp(NOW + 3600 + SETTLE_GRACE_SECONDS + 1);
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[late]))
        .is_err());
}

#[test]
fn slip_expiry_beyond_pass_expiry_is_rejected() {
    let f = fixture();
    let s = f.slip(1, 1, FARE, 1, f.pass_expiry + 3600);
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[s]))
        .is_err());
}

#[test]
fn refund_only_after_expiry_and_only_once() {
    let f = fixture();
    let s = f.slip(1, 1, FARE, 1, NOW + 3600);
    f.client.settle_batch(&f.payout(), &f.batch(&[s]));
    assert!(f.client.try_refund(&f.pass_id).is_err());
    f.env.ledger().set_timestamp(f.pass_expiry + 1);
    let before = f.balance(&f.passenger);
    let refunded = f.client.refund(&f.pass_id);
    assert_eq!(refunded, 50_000_000 - FARE);
    assert_eq!(f.balance(&f.passenger), before + refunded);
    assert!(f.client.try_refund(&f.pass_id).is_err());
    // A closed pass can never settle again.
    let s2 = f.slip(1, 1, FARE, 2, NOW + 3600);
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[s2]))
        .is_err());
}

#[test]
fn open_pass_validation() {
    let f = fixture();
    let pubkey = BytesN::from_array(&f.env, &f.device.verifying_key().to_bytes());
    // total cap above locked amount
    assert!(f
        .client
        .try_open_pass(&f.passenger, &pubkey, &100, &50, &200, &(NOW + 3600))
        .is_err());
    // cap per slip above total cap
    assert!(f
        .client
        .try_open_pass(&f.passenger, &pubkey, &100, &90, &50, &(NOW + 3600))
        .is_err());
    // expiry in the past
    assert!(f
        .client
        .try_open_pass(&f.passenger, &pubkey, &100, &50, &50, &(NOW - 1))
        .is_err());
    // zero amount
    assert!(f
        .client
        .try_open_pass(&f.passenger, &pubkey, &0, &0, &0, &(NOW + 3600))
        .is_err());
}

#[test]
fn route_and_gate_registration_are_immutable() {
    let f = fixture();
    assert!(f
        .client
        .try_register_route(&f.operator, &1, &1, &9)
        .is_err());
    let payout_base = Address::from_str(&f.env, PAYOUT_BASE);
    assert!(f
        .client
        .try_register_gate(&f.admin, &101, &payout_base, &999)
        .is_err());
    // Only the route creator can deactivate it.
    assert!(f
        .client
        .try_set_route_active(&f.admin, &1, &false)
        .is_err());
    f.client.set_route_active(&f.operator, &1, &false);
    let s = f.slip(1, 1, FARE, 1, NOW + 3600);
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[s]))
        .is_err());
}

#[test]
fn pause_blocks_new_passes_but_not_settlement_or_refund() {
    let f = fixture();
    f.client.set_paused(&true);
    let pubkey = BytesN::from_array(&f.env, &f.device.verifying_key().to_bytes());
    assert!(f
        .client
        .try_open_pass(&f.passenger, &pubkey, &100, &50, &50, &(NOW + 3600))
        .is_err());
    let s = f.slip(1, 1, FARE, 1, NOW + 3600);
    assert_eq!(f.client.settle_batch(&f.payout(), &f.batch(&[s])), FARE);
    f.env.ledger().set_timestamp(f.pass_expiry + 1);
    assert_eq!(f.client.refund(&f.pass_id), 50_000_000 - FARE);
}

#[test]
fn top_up_raises_locked_and_total_cap() {
    let f = fixture();
    assert_eq!(f.client.top_up(&f.pass_id, &10_000_000), 60_000_000);
    let pass = f.client.get_pass(&f.pass_id).unwrap();
    assert_eq!(pass.total_cap, 60_000_000);
    assert!(f.client.try_top_up(&f.pass_id, &0).is_err());
}

#[test]
fn batch_limits_and_mixed_gates() {
    let f = fixture();
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &Vec::new(&f.env))
        .is_err());
    let payout_base = Address::from_str(&f.env, PAYOUT_BASE);
    f.client.register_gate(&f.operator, &102, &payout_base, &421);
    let s1 = f.slip(1, 1, FARE, 1, NOW + 3600);
    let s2 = f.signed(1, 102, 1, FARE, 2, NOW + 3600, &f.device);
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[s1, s2]))
        .is_err());
}

#[test]
fn zone_mismatch_is_rejected() {
    let f = fixture();
    let s = f.slip(1, 2, FARE, 1, NOW + 3600);
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[s]))
        .is_err());
}

#[test]
fn unknown_pass_route_gate_are_rejected() {
    let f = fixture();
    let mut s = f.slip(1, 1, FARE, 1, NOW + 3600);
    s.pass_id = 999;
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[s]))
        .is_err());
    let s = f.slip(77, 1, FARE, 1, NOW + 3600);
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[s]))
        .is_err());
}

#[test]
fn batch_at_max_batch_settles_and_one_over_is_rejected() {
    let f = fixture();
    // 32 slips of 0.5 against a 5.0 total cap would cross the cap, so use a
    // second pass with headroom: top up first, then settle exactly MAX_BATCH.
    f.client.top_up(&f.pass_id, &200_000_000);
    let slips: alloc::vec::Vec<Slip> = (1..=MAX_BATCH as u64)
        .map(|nonce| f.slip(1, 1, FARE, nonce, NOW + 3600))
        .collect();
    let total = f.client.settle_batch(&f.payout(), &f.batch(&slips));
    assert_eq!(total, FARE * MAX_BATCH as i128);
    let over: alloc::vec::Vec<Slip> = (100..100 + MAX_BATCH as u64 + 1)
        .map(|nonce| f.slip(1, 1, FARE, nonce, NOW + 3600))
        .collect();
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&over))
        .is_err());
}

#[test]
fn refund_after_expiry_closes_the_settlement_grace_window() {
    // Honest boundary, proven: the 7 day grace only helps while the pass is
    // still open. Once the passenger refunds after pass expiry, the pass is
    // closed and an unsettled slip inside its grace window can no longer
    // settle. Gates must settle before pass expiry.
    let f = fixture();
    let s = f.slip(1, 1, FARE, 1, f.pass_expiry);
    f.env.ledger().set_timestamp(f.pass_expiry + 1);
    assert_eq!(f.client.refund(&f.pass_id), 50_000_000);
    assert!(f
        .client
        .try_settle_batch(&f.payout(), &f.batch(&[s]))
        .is_err());
}
