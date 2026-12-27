# Contributing to Tripkeep

Start with the [key-free demo](README.md#quick-start). For the storage and service boundaries, read [How Tripkeep keeps the original trip](docs/ARCHITECTURE.md).

## Report a problem

Describe the screen, language, browser, travel mode and actions that reproduce it. Include the expected result and what happened. Use the sample trip or public landmarks. Remove private addresses, saved labels, access tokens and exact location history from screenshots and logs.

## Change the code

1. Reproduce the issue with a small case in [tests](tests). Use fixed times and intercepted responses for schedule changes.
2. Make the narrowest change that handles the case. Keep search, selection and permission to follow independent.
3. Run the [verification steps](docs/GUIDE.md#verify-it-yourself). For a UI change, check both languages at a narrow viewport. For a routing change, check the original trip after a reload.
4. Explain the rider-visible effect, the tests run and anything still unverified. Update [credits](THIRD_PARTY.md) if a new data source, asset or model is included.

Never commit `.env.local`, real credentials, a personal browser profile or a passenger recording. The standard checks require no paid service.
