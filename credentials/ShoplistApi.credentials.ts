import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	Icon,
	INodeProperties,
} from 'n8n-workflow';

export class ShoplistApi implements ICredentialType {
	name = 'shoplistApi';

	displayName = 'Shoplist API';

	icon: Icon = { light: 'file:../icons/shoplist.svg', dark: 'file:../icons/shoplist.dark.svg' };

	documentationUrl = 'https://shoplist.co/docs/quickstart';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'A Shoplist API key. Give it the scopes of the operations you use: stores:read, lists:read, apps:read, contacts:search and contacts:reveal.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: { Authorization: '=Bearer {{$credentials.apiKey}}' },
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://api.shoplist.co',
			url: '/v1/me',
			method: 'GET',
			headers: { 'User-Agent': 'shoplist-n8n' },
		},
	};
}
