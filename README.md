# Society4

Society4 is an open-source backbone for people who help each other: a layer on top of normal life, not a second economy.

There is no token and no currency. The backbone keeps a confirmed record of who helped whom, so small groups ("circles") can share load fairly: daycare rotations, shared tools, skills and one-off help.

## Stage 1: what is being built

- **Person:** a self-sovereign identity on Gnosis Chain, with a hidden wallet (no seed phrases). You join when two members vouch for you. If you lose your key, 4 of your 4-5 guardians can give you a new one.
- **App teams:** each team hosts its own app server, installed with one command.
- **Circles:** a circle agreement, invites, and a contribution log confirmed by the people who were helped. Silence counts as yes after 7 days.
- **Data:** personal data stays in an encrypted database off-chain. Only hashes and confirmations go on-chain.

## Layout

- `contracts/`: smart contracts (Solidity, Foundry)
- `server/`: the app server each app team runs (TypeScript, PostgreSQL)
- `docker-compose.yml`: one-command install of the server

## License

AGPL-3.0. If you run a changed version of Society4 on a server, you share your changes back with the community.
