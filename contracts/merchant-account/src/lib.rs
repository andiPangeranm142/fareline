//! Merchant account: the contract address behind a gate payout W... address.
//!
//! Settlement pays this contract with a mux id that names the gate. Funds for
//! every gate land in one balance, while the mux id in each transfer event
//! and the vault gate-route totals keep reconciliation per gate and route.
//! Only the owner can withdraw.

#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
    MuxedAddress,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Owner,
    Token,
}

#[contractevent]
pub struct Withdrawn { pub amount: i128 }

#[contract]
pub struct MerchantAccount;

#[contractimpl]
impl MerchantAccount {
    pub fn __constructor(env: Env, owner: Address, token: Address) {
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().extend_ttl(100_000, 500_000);
    }

    pub fn balance(env: Env) -> i128 {
        let token_id: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        token::Client::new(&env, &token_id).balance(&env.current_contract_address())
    }

    pub fn withdraw(env: Env, to: MuxedAddress, amount: i128) -> Result<i128, Error> {
        let owner: Address = env.storage().instance().get(&DataKey::Owner).unwrap();
        owner.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let token_id: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        token::Client::new(&env, &token_id).transfer(
            &env.current_contract_address(),
            &to,
            &amount,
        );
        Withdrawn { amount }.publish(&env);
        Ok(amount)
    }

    pub fn owner(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Owner).unwrap()
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::Address as _;
    use soroban_sdk::{token::StellarAssetClient, Address, Env};

    #[test]
    fn owner_withdraws_and_stranger_cannot() {
        let env = Env::default();
        env.mock_all_auths();
        let owner = Address::generate(&env);
        let stranger = Address::generate(&env);
        let token_admin = Address::generate(&env);
        let token_id = env.register_stellar_asset_contract_v2(token_admin.clone()).address();
        StellarAssetClient::new(&env, &token_id).mint(&owner, &1_000);
        let merchant_id = env.register(MerchantAccount, (owner.clone(), token_id.clone()));
        let client = MerchantAccountClient::new(&env, &merchant_id);
        token::Client::new(&env, &token_id).transfer(&owner, &merchant_id, &700);
        assert_eq!(client.balance(), 700);
        let dest: MuxedAddress = stranger.clone().into();
        // Stranger auth is mocked, so use auth recording to prove the owner
        // is the required signer for withdraw.
        client.withdraw(&dest, &200);
        let auths = env.auths();
        assert_eq!(auths.len(), 1);
        assert_eq!(auths[0].0, owner);
        assert_eq!(client.balance(), 500);
        assert!(client.try_withdraw(&dest, &0).is_err());
    }
}
