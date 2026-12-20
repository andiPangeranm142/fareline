# FareLine demo video storyboard

Format: 1280x720, English narration in the builder cloned voice, burned
subtitles, real product screens from the browser QA run. No mock screens.

| Shot | Picture | Narration |
|---|---|---|
| 1 | Title card, transit signage cobalt and signal yellow | The gate has no signal. The fare still clears. This is FareLine. |
| 2 | Passenger stop, pass locked on testnet | A passenger locks funds in a Soroban vault on Stellar testnet, and registers a device key with hard spending caps. |
| 3 | Fare slip ticket with QR | Then the network can die. The phone signs a fare slip offline, binding the route, the zone, the fare, the gate, and a nonce. |
| 4 | Gate validator ACCEPT with offline banner | At the gate, offline mode cuts every network call. The validator still checks the signature, the fare table, the caps, and the expiry. Accept. |
| 5 | Limits stop attack checks | Show the same slip twice, and the gate rejects it locally. Tamper with the fare, and the signature breaks. |
| 6 | Settled batch screen | When signal returns, queued slips settle in one batch. The vault checks every signature again, burns each nonce, and pays the gate through its muxed W address. |
| 7 | Operator reconciliation | The operator reads reconciliation per gate and per route, straight from the chain. |
| 8 | Closing card with live demo address | No offline magic. Locked funds, hard caps, and honest limits. FareLine. |

Motion: slow push-in on each product screen, hard cuts on narration beats,
subtitle band at the bottom, route line progress motif on title cards.
Audio: cloned voice narration, no music bed so the voice stays clear.

Presentation direction: transit signage identity of FareLine itself, cobalt
field, signal yellow route line, station dots and ticket stub. Large two
line headlines, moving background from the first frame, real product
captures with pan and zoom, actor cards sliding in, an animated concept
diagram, verdict stamps with a settle bounce, an on-chain proof card with
the real settlement transaction, fail-closed attack scenes, honest limits,
and a try-it-live closing. Layout, motion, palette and story are FareLine
own, distinct from any other offline payment demo. Narration is the builder
cloned voice at natural tempo, about 140 words per minute.
