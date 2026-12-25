# n8n-nodes-shoplist

This is an n8n community node. It lets you use [Shoplist](https://shoplist.co) in your n8n workflows.

Shoplist is market intelligence for the Shopify ecosystem. Find stores by country, category, traffic and installed apps, enrich a list of domains, look up any Shopify app, and reach the people who run the stores. The **Shoplist** node also works as a tool for the n8n AI Agent, and the **Shoplist Trigger** node starts a workflow each time a store joins one of your lists.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/sustainable-use-license/) workflow automation platform.

[Installation](#installation)  
[Trigger](#trigger)  
[Operations](#operations)  
[Credentials](#credentials)  
[Compatibility](#compatibility)  
[Usage](#usage)  
[Resources](#resources)  
[Version history](#version-history)

## Installation

On n8n Cloud, open the nodes panel, search for **Shoplist**, and install it. This works once n8n has verified the node.

On self-hosted n8n, go to **Settings > Community Nodes**, select **Install**, and enter `n8n-nodes-shoplist`. See the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation.

## Trigger

**Shoplist Trigger** starts your workflow with the event **New Store on a List**: a Shopify store joined one of your store lists in Shoplist. Pick the **List** from the dropdown, where each list shows how many stores it holds, or enter its ID or URL.

- You get one item per new store, each one once. It holds the store with its public email and phone, why it is on the list (`reason`, `reason_at`), when it joined (`joined_at`), and your team's `list_status` and `note`.
- The trigger starts from the moment you activate the workflow. Stores already on the list stay out of it. To send those too, run List > **Get Stores** once.
- Picking another list starts again from that list's newest store.
- **Execute step** shows up to 3 stores from the list as sample data, and changes nothing about what the active workflow sends.
- Lists refresh once a day, so set **Poll Times** to every few hours.
- Turn off **Simplify** to get the full store record, and choose its groups in **Include**.

## Operations

**Store**

- **Search**: find Shopify stores that match your filters, such as countries, categories, apps, traffic tiers, Shopify Plus, and public email or phone. Returns one item per store.
- **Search by App**: find the Shopify stores that run an app. Takes the same filters except **Apps**. Returns one item per store.
- **Count**: count the stores that match your filters, without returning them.
- **Get**: get one store by domain, Shoplist store ID or storefront URL.
- **Enrich Domains**: look up to 100 domains or storefront URLs at once. Returns one item per domain with its outcome.

**App**

- **Get**: get one Shopify app by App Store handle, Shoplist app ID or App Store URL.

**List**

- **Get Many**: get the store lists you can open in Shoplist. Returns one item per list.
- **Get Stores**: get the stores on a list, the newest to join first, with why and when each one joined, your team's status and your note. Set **Options > Joined After** to get only the stores that joined later. Returns one item per store.

**Contact**

- **Search**: find people at stores your team has unlocked in Shoplist. Names are masked. Returns one item per contact.
- **Reveal**: get the email addresses and phone numbers of up to 10 contacts from **Search**. Returns one item per contact. Contacts at stores your team has unlocked cost 0 credits, and the node never spends more than its **Credit Limit**.

**Search**, **Search by App**, Contact **Search** and both List operations page through Shoplist for you. Turn on **Return All** to get every result, or leave it off and set **Limit** (50 by default).

Operations that return stores or apps have **Simplify**, which is on by default. It returns the 10 most useful fields, and stores on a list add their public email and phone and their list fields. Turn it off to get the full Shoplist record.

## Credentials

1. Sign up at [shoplist.co](https://shoplist.co) if you don't have an account.
2. Create an API key in Shoplist. See the [Shoplist API quickstart](https://shoplist.co/docs/quickstart).
3. Give the key the scopes of the operations you use: `stores:read` for Store operations, `lists:read` for the Shoplist Trigger and List operations, `apps:read` for App operations and for app handles in filters, `contacts:search` for Contact > Search, and `contacts:reveal` for Contact > Reveal.
4. In n8n, create a **Shoplist API** credential and paste the key. n8n tests the key when you save the credential.

The node signs in with an API key only. Shoplist's OAuth sign-in is open only to partner apps that Shoplist registers, so n8n users have no way to get the client ID and secret that an OAuth2 credential needs.

## Compatibility

Requires n8n 1.123.0 or later. Tested with n8n 1.123.0 and n8n 3.5.4.

## Usage

### Example: find US stores that use Klaviyo

1. Add the **Shoplist** node and select your **Shoplist API** credential.
2. Set **Resource** to **Store** and **Operation** to **Search**.
3. Leave **Return All** off and set **Limit** to `3`.
4. Under **Filters**, select **Add Filter > Apps** and enter `klaviyo-email-marketing`, the handle from the app's App Store URL. You can also paste the full URL, `https://apps.shopify.com/klaviyo-email-marketing`.
5. Select **Add Filter > Countries** and enter `US`.
6. Select **Execute step**.

The node returns one item per store. With **Simplify** on, each item looks like this:

```json
{
	"id": "94b68b94-8ed5-4280-b32b-039c5a940a8c",
	"domain": "kyliecosmetics.com",
	"name": "Kylie Cosmetics",
	"url": "https://kyliecosmetics.com",
	"status": "open",
	"category": "Health & Beauty",
	"country": "US",
	"traffic_rank_tier": "Top 500k",
	"estimated_annual_revenue": "$20M–$50M",
	"app_count": 15
}
```

To try it, copy this workflow and paste it into an empty n8n canvas, then select your **Shoplist API** credential in the Shoplist node:

```json
{
	"name": "Shoplist: US stores that use Klaviyo",
	"nodes": [
		{
			"parameters": {},
			"name": "When clicking 'Execute workflow'",
			"type": "n8n-nodes-base.manualTrigger",
			"typeVersion": 1,
			"position": [0, 0]
		},
		{
			"parameters": {
				"resource": "store",
				"operation": "search",
				"limit": 3,
				"filters": {
					"apps": ["klaviyo-email-marketing"],
					"countries": ["US"]
				},
				"options": {}
			},
			"name": "Shoplist",
			"type": "n8n-nodes-shoplist.shoplist",
			"typeVersion": 1,
			"position": [220, 0]
		}
	],
	"connections": {
		"When clicking 'Execute workflow'": {
			"main": [
				[
					{
						"node": "Shoplist",
						"type": "main",
						"index": 0
					}
				]
			]
		}
	}
}
```

To get every matching store, turn on **Return All**. Each store returned counts toward your Shoplist store credits, so use **Count** first to see how many stores match.

### Example: send each new store to HubSpot

1. Add the **Shoplist Trigger** node, select your **Shoplist API** credential and pick a **List**.
2. Set **Poll Times** to every 6 hours.
3. Add a **Filter** node that keeps items where `{{ $json.email }}` is not empty.
4. Add the **HubSpot** node with **Resource** set to **Contact** and **Operation** to **Create or Update**. Set **Email** to `{{ $json.email }}`, then add **Company Name** with `{{ $json.name }}` and **Website URL** with `{{ $json.url }}`.
5. Activate the workflow.

Every store that joins the list becomes a HubSpot contact. HubSpot matches contacts by email, so a store that is already there is updated.

### Other tips

- **Advanced Filters (JSON)** in **Filters** takes any filter from the [Shoplist API](https://shoplist.co/docs), such as `{"currencies": ["USD"]}`. The other filters take priority over the same keys in the JSON.
- **Get** accepts a storefront URL in the **By Domain** mode too. The node keeps only the domain.
- Each store the trigger or **Get Stores** returns counts once per billing period toward your Shoplist store allowance, however often you read it. **Get Many** for lists is free.
- A store that leaves a list and joins it again later is sent again. Match on `domain` in your other tool to keep one record per store.
- For **Enrich Domains**, each input item can carry up to 100 domains. Split longer lists across items.
- When Shoplist answers with an error, the node says what happened and what to change, with the Shoplist request ID for support.

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [Shoplist API documentation](https://shoplist.co/docs)
- [Shoplist API quickstart](https://shoplist.co/docs/quickstart)

## Version history

See [CHANGELOG.md](CHANGELOG.md).

- **0.4.0**: adds the **Shoplist Trigger** node and the **List** resource. Give your API key the `lists:read` scope to use them. Existing workflows keep working as they are.
- **0.3.0**: the first release from this repository. List operations page for you with **Return All** and **Limit** and return one item per record. Optional parameters live in **Filters** and **Options**. Adds **Simplify** and resource locators for stores and apps. This release changes parameter names, so workflows built with 0.2.x need their Shoplist nodes set up again.
- **0.2.x**: earlier releases, published from the shoplist-connectors repository.
