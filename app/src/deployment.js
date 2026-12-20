// Testnet deployment addresses and proof transactions. Written by app/scripts/deploy.mjs.
export default {
  "network": "testnet",
  "rpcUrl": "https://soroban-testnet.stellar.org",
  "horizonUrl": "https://horizon-testnet.stellar.org",
  "vaultContract": "CDT6L3P7I7P5FMW4SWKDOGWR7HAAXCXAAB7CO4PTKY3FYIJKNFJUPYLE",
  "merchantContract": "CD3D65VJXVNZEMFPYTNYX7TASEZF6EDLIVZGLT33QGI3CO2BYNXCTJET",
  "tokenContract": "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  "tokenLabel": "XLM (testnet)",
  "operator": "GCD55KCXLHR6LZV7KAXO57MGLG4HZL2DTRIET7GCDOQMC22ONBILXR7T",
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
      "payout": "CD3D65VJXVNZEMFPYTNYX7TASEZF6EDLIVZGLT33QGI3CO2BYNXCTJET",
      "muxId": 101
    },
    {
      "id": 102,
      "name": "Stadium Gate 4",
      "payout": "CD3D65VJXVNZEMFPYTNYX7TASEZF6EDLIVZGLT33QGI3CO2BYNXCTJET",
      "muxId": 102
    }
  ],
  "proof": {
    "merchantUploadTx": "a3df8c0fb7ec5bc8fec67087017dc9b0858717f954a3ab597460eaa57b634eb5",
    "merchantDeployTx": "605058b87d8da9e654ca4dfa4f37553f6150b0f6498cd11fd67a6fc94af12f4c",
    "vaultUploadTx": "23c59a32dbd3712eeec13b93246bee5eb12e7e7026aeb39bdecc149ca88ed716",
    "vaultDeployTx": "8fddadf4f4a405f626f9704552f27bb349fca89a922f5813b2f3a5acc195b6f6",
    "routeTxs": {
      "1": "99a91043018c5f812ce28ff03ff2281d564d04ed6e42c8f9f8c8a825c3dbd545",
      "2": "00b9e5b2601170884acf18a4148527537fd91689e43869f6ba1439704202abec",
      "3": "107c33a3db679f6e13e41351581d9c1c3d11d9b04762dadd77b30c77640a4cd6"
    },
    "gateTxs": {
      "101": "93950bbb6391c7b806a778f9ca0c4e889509b5a52eb785a56fd9fc2bf55ebf49",
      "102": "47c39debcf1cf5d05479dbc7fbc06cfe3781e16015fca3b09a6e97925531face"
    },
    "openPassTx": "615aec21c5694721d84b2305ef0da6ac0b5cf8074daa5f6dbcb8a2e1e4cdbdfe",
    "proofPassId": 1,
    "settleGate101Tx": "a29ebd0e5d02d42be1bacb30d2dbd2556c02a6f9d9fc926bdbc2717c354cb262",
    "settleGate102Tx": "a04c00a55d4c9bfbe1d37d4ca2ea286ba831aad34f77e64e6fa8245f30fad071",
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
