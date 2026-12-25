# Changelog

## 0.4.0 (2026-12-24)

Start a workflow each time a store joins one of your Shoplist lists. The trigger and the List operations need an API key with the `lists:read` scope. Existing workflows keep working as they are.

### Added

- **Shoplist Trigger** node with the event **New Store on a List**. It sends each new store once, with its public email and phone, why and when it joined, and your team's status and note.
- **List** resource with **Get Many**, which returns your store lists, and **Get Stores**, which returns the stores on a list, optionally only those that joined after a time.
- A **List** dropdown that shows how many stores each list holds, so lists that share a name are easy to tell apart.

### Changed

- Shoplist errors about scopes, the store allowance and missing records also cover lists.

## 0.3.0 (2026-12-08)

First release from this repository, [shoplist-org/n8n-nodes-shoplist](https://github.com/shoplist-org/n8n-nodes-shoplist). Earlier versions were published from `shoplist-org/shoplist-connectors`.

This release changes parameter names and output, so Shoplist nodes in workflows built with 0.2.x need to be set up again.

### Changed

- Store > Search, Store > Search by App and Contact > Search page through Shoplist inside the node. Use **Return All** to get every result, or **Limit** (default 50). The `Cursor`, `Result Limit` and `Return First N` fields are gone.
- List operations, Enrich Domains and Reveal return one n8n item per record instead of one item that wraps a page.
- Optional parameters moved into collections: store filters and **Advanced Filters (JSON)** into **Filters**, **Sort** into **Options**, and the Contact > Search fields into **Filters**.
- Operations renamed: Store > Find is now **Get**, App > Find is now **Get**, and Store > Find Using App is now **Search by App**. Actions use the verb of their operation, such as "Search stores" and "Get app".
- Parameter names are camelCase, for example `contactIds` and `maxCredits`.
- API failures appear as n8n API errors that say what to change, with the Shoplist request ID. Input checks name the parameter.
- The node is built with `n8n-node build` from TypeScript in this repository. The Shoplist API client code it uses is part of the node source.

### Added

- **Simplify** on operations that return stores or apps, on by default, which returns the 10 most useful fields.
- Resource locators: **Store** by domain, ID or URL, and **App** from a searchable list, by handle, ID or App Store URL.
- The **Apps** filter accepts App Store handles and URLs as well as Shoplist app IDs.

### Removed

- Unused client code: the direct `fetch` fallback, the `/v1/me` client call and the partner OAuth settings. The API key credential is the only way to connect.
