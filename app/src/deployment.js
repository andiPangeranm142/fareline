// Testnet deployment addresses and proof transactions. The live demo runs
// on the Circle testnet USDC vault; the earlier XLM deployment is archived
// in docs/proof-xlm.json. Proof record: docs/stablecoin-proof.json.
export default {
  "network": "testnet",
  "rpcUrl": "https://soroban-testnet.stellar.org",
  "horizonUrl": "https://horizon-testnet.stellar.org",
  "vaultContract": "CBXUPACZYFMW4UFAOV6B6D4KQFXNT3SOVGMSHTLBNVE3ITS4H53ZPLQT",
  "merchantContract": "CA6BYLRJGOGGWWKSUZIJGZG33ZV3HC35WRL3CWU24LBD6THVEZLVV5CS",
  "tokenContract": "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  "tokenCode": "USDC",
  "tokenIssuer": "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  "tokenLabel": "Circle USDC (Stellar testnet)",
  "operator": "GCSDE75EDCBK74KGFG2LGV3JXXEBQMRSUYFGF24SF4YUBJWDZKRCSSYI",
  "routes": [
    {
      "id": 1,
      "name": "City Loop",
      "zone": 1,
      "fareStroops": "5000000"
    },
    {
      "id": 2,
      "name": "Airport Express",
      "zone": 2,
      "fareStroops": "20000000"
    },
    {
      "id": 3,
      "name": "Stadium Shuttle",
      "zone": 3,
      "fareStroops": "12500000"
    }
  ],
  "gates": [
    {
      "id": 101,
      "name": "Central Station Gate A",
      "payout": "CA6BYLRJGOGGWWKSUZIJGZG33ZV3HC35WRL3CWU24LBD6THVEZLVV5CS",
      "muxId": 101
    },
    {
      "id": 102,
      "name": "Stadium Gate 4",
      "payout": "CA6BYLRJGOGGWWKSUZIJGZG33ZV3HC35WRL3CWU24LBD6THVEZLVV5CS",
      "muxId": 102
    }
  ],
  "proof": {
    "merchantDeployTx": "d6063a69835fab053720d854f3ea0e5234fc157f991085e71f4029aac625e198",
    "vaultDeployTx": "5d22f5f705956b776c0beff585589f43cf39a67413b46b19ab70775335cefa02",
    "trustlineTx": "fbf0ec04a97bd2831f3ae4652b4d5e332329f4ef132cfe3a0d6b4193d7bd4422",
    "buyUsdcTx": "2b92d941f1d14e2f15fa49a6cb768b2764a68080773aaa2bbaca96581f7ee5ff",
    "routeTxs": {
      "1": "912424b3413e49abb3c2e853e45151bcca1b5ad8afcf2c2338e9f7b260fc4a40",
      "2": "8483c4403116853e9af38100fcfcf8b9978baade64ff3f33ef178c29512b1776",
      "3": "9414107261843e3ed1cfd842dbfa9bd85b69e6d0f1a69c1a3e9d62dc7ede59ae"
    },
    "gateTxs": {
      "101": "1ccea4571cdb0ebed7f8f9c2dd598ab4938fe88a1b29955a6a63021434cf185b",
      "102": "360ba6fb5d133f8081dac2bbdcff8ffba8223f78338dd8d17194c11c4609a82c"
    },
    "openPassTx": "fe342f46e4add25364453e8297029064a31e85b747e9598abcb9e3a584ee5f33",
    "proofPassId": 1,
    "settleGate101Tx": "1bd791c34a74f2470039fbd38a6c7a57bb266a6c9a216e46495cbbdcb2bd8fdb",
    "settleGate102Tx": "3618331a1ee6f397828b7777fd2d5b602d5229b95315ecf73d5119a57922bdcf",
    "replayRejected": "Nullifier already used: this slip nonce has already settled. Replay rejected on chain.",
    "merchantBalanceStroops": "22500000",
    "totals": {
      "gate101Route1": {
        "amount": "10000000",
        "count": 2
      },
      "gate102Route3": {
        "amount": "12500000",
        "count": 1
      }
    }
  }
};
