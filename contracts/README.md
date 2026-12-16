# Contracts

## Identity (`src/Identity.sol`)

One record per person, with a stable id, so a lost key never means a lost history.

- **Founding:** the deployer adds the first members directly, then closes founding for good.
- **Joining:** anyone can ask to join. Two members vouching makes them a member.
- **Guardians:** a member names 4 or 5 guardians (other members).
- **Recovery:** when 4 guardians approve the same new key, it takes effect after 3 days. If the person still has their key, they can cancel in that time.
- **Privacy:** no personal data on-chain, only ids, keys and timestamps.

## Run the tests

Install [Foundry](https://book.getfoundry.sh/), then:

```sh
git submodule update --init --recursive
cd contracts
forge test
```
