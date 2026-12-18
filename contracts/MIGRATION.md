# Moving to the real network

Chiado is only for testing. Before any real use, the backbone moves to Gnosis (issue #13). Chiado can also be reset, which needs the same steps.

The backbone keeps every app, circle update and contribution object in its own database, and the chain only holds a public copy. So moving is just writing that copy again:

1. Deploy the log on the new network (`contracts/README.md`). With the same deploy key, it gets the same address.
2. Point the backbone at it (`S4_RPC_URL`, `S4_LOG`) and give its key some xDAI.
3. Run `npm run migrate` in `server/`. It registers every app again with the same number, then writes every stored batch again, oldest first, with the same windows. The batch numbers stay the same.
4. Pause again what was paused. The migrate step does this for you.

Anyone can compare the old and new network: the same apps, circles and contributions, in the same windows.

People don't move at all: their Society4 number lives at the login, not on-chain.
