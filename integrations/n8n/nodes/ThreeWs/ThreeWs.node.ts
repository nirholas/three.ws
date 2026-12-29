import { createHash } from 'node:crypto';
import {
	NodeConnectionTypes,
	NodeOperationError,
	sleep,
	type IBinaryKeyData,
	type IDataObject,
	type IExecuteFunctions,
	type IHttpRequestOptions,
	type INodeExecutionData,
	type INodeType,
	type INodeTypeDescription,
} from 'n8n-workflow';
import {
	embedCode,
	getAsset,
	inspectModel,
	renderView,
	searchAssets,
	simplifyAsset,
} from './catalog';
import {
	fieldProperties,
	operationProperties,
	optionsProperty,
	resourceProperty,
} from './descriptions';
import {
	ForgeFailure,
	generateAvatar,
	getJob,
	jobOutput,
	normalizeBaseUrl,
	refineModel,
	settle,
	submitForge,
	submitRig,
	type GenerationOutput,
	type HttpRequest,
	type RefineMode,
	type Tier,
} from './forge';

function requester(ctx: IExecuteFunctions): HttpRequest {
	return async (options) => {
		const request: IHttpRequestOptions = {
			method: options.method,
			url: options.url,
			headers: options.headers,
			body: options.body as IDataObject | undefined,
			timeout: options.timeout,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
			...(options.binary ? { encoding: 'arraybuffer', json: false } : { json: true }),
		};
		if (options.binary && options.body) {
			request.body = JSON.stringify(options.body);
			request.headers = { ...options.headers, 'content-type': 'application/json' };
		}
		const response = (await ctx.helpers.httpRequestWithAuthentication.call(
			ctx,
			'threeWsApi',
			request,
		)) as {
			statusCode: number;
			body: unknown;
			headers?: Record<string, unknown>;
		};
		return { statusCode: response.statusCode, body: response.body, headers: response.headers };
	};
}

export class ThreeWs implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'three.ws',
		name: 'threeWs',
		icon: { light: 'file:threews.svg', dark: 'file:threews.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Generate, refine, rig and inspect 3D models and avatars, and search ready-made 3D assets on three.ws',
		defaults: { name: 'three.ws' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'threeWsApi', required: true }],
		properties: [resourceProperty, ...operationProperties, ...fieldProperties, optionsProperty],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];
		const resource = this.getNodeParameter('resource', 0) as string;
		const operation = this.getNodeParameter('operation', 0) as string;
		const http = requester(this);
		// Forge files every model under the x-forge-client handle, so one handle
		// per workflow keeps a workflow's models together in the account.
		const handle = `n8n-${this.getWorkflow().id ?? 'workflow'}`;
		// One key per execution, node, run, item and operation: if n8n retries the
		// node after a timeout, Forge returns the original job instead of making a
		// second model. The run index stays the same when n8n retries a workflow step
		// and moves on with each pass of a loop, so a pass is a new request.
		// When an agent invokes the node as a tool directly, n8n moves the run index
		// on with every try, and tools built side by side for different agent items
		// start from the same one. Those calls are told apart by what they ask for.
		const executionId = this.getExecutionId?.() ?? `${Date.now()}`;
		const nodeId = this.getNode().id;
		// n8n 1.x and early 2.x have no isToolExecution. There, as in later versions,
		// only a workflow step can answer a webhook, so only it has sendResponse.
		const isToolCall = this.isToolExecution?.() ?? !('sendResponse' in this);

		for (let i = 0; i < items.length; i++) {
			try {
				const options = this.getNodeParameter('options', i, {}) as { baseUrl?: string };
				const baseUrl = normalizeBaseUrl(options.baseUrl);
				const keyFor = (request: IDataObject) => {
					const run = isToolCall
						? createHash('sha256').update(JSON.stringify(request)).digest('hex').slice(0, 32)
						: (this.getWorkflowDataProxy(i).$runIndex as number);
					return `n8n-${executionId}-${nodeId}-${run}-${i}-${resource}-${operation}`;
				};
				const runOptions = () => {
					const wait = this.getNodeParameter('wait', i, true) as boolean;
					const timeoutSeconds = wait
						? (this.getNodeParameter('timeoutSeconds', i, 600) as number)
						: 0;
					return { wait, timeoutMs: timeoutSeconds * 1000, sleep };
				};
				const text = (name: string) =>
					((this.getNodeParameter(name, i, '') as string) ?? '').trim();
				const push = (json: IDataObject, binary?: IBinaryKeyData) =>
					out.push({ json, ...(binary ? { binary } : {}), pairedItem: { item: i } });

				if (resource === 'model' && operation === 'generate') {
					const prompt = text('prompt');
					const tier = this.getNodeParameter('tier', i) as Tier;
					const job = await submitForge(
						http,
						baseUrl,
						handle,
						{ prompt, tier },
						sleep,
						keyFor({ prompt, tier }),
					);
					push(asJson(await settle(http, baseUrl, handle, job, runOptions(), { prompt, tier })));
				} else if (resource === 'model' && operation === 'generateFromImage') {
					const imageUrl = text('imageUrl');
					const job = await submitForge(
						http,
						baseUrl,
						handle,
						{ imageUrl, tier: 'standard' },
						sleep,
						keyFor({ imageUrl }),
					);
					push(asJson(await settle(http, baseUrl, handle, job, runOptions(), { imageUrl })));
				} else if (resource === 'model' && operation === 'refine') {
					const fields = this.getNodeParameter('refineFields', i, {}) as {
						parentPrompt?: string;
						mode?: RefineMode;
					};
					const result = await refineModel(
						http,
						baseUrl,
						handle,
						{
							glbUrl: text('glbUrl'),
							instruction: text('instruction'),
							parentPrompt: fields.parentPrompt,
							mode: fields.mode ?? 'auto',
						},
						sleep,
					);
					push(asJson(result));
				} else if (resource === 'model' && operation === 'rig') {
					const glbUrl = text('glbUrl');
					const job = await submitRig(http, baseUrl, handle, glbUrl, sleep, keyFor({ glbUrl }));
					const result = await settle(http, baseUrl, handle, job, runOptions(), {
						meshUrl: glbUrl,
					});
					push(asJson({ ...result, rigged: result.status === 'done' }));
				} else if (resource === 'model' && operation === 'inspect') {
					const glbUrl = text('glbUrl');
					const views = this.getNodeParameter('views', i, []) as string[];
					const report = await inspectModel(http, baseUrl, glbUrl);
					let binary: IBinaryKeyData | undefined;
					if (views.length) {
						const size = this.getNodeParameter('size', i, 512) as number;
						const prefix = text('binaryPropertyPrefix') || 'view';
						binary = {};
						for (const view of views) {
							const png = await renderView(http, baseUrl, glbUrl, view, size);
							binary[`${prefix}_${view.replace(/[^a-z0-9]+/gi, '_')}`] =
								await this.helpers.prepareBinaryData(png, `${view}.png`, 'image/png');
						}
					}
					push(
						{
							glbUrl,
							valid: report.valid ?? null,
							sizeBytes: report.sizeBytes ?? null,
							stats: (report.stats ?? null) as IDataObject | null,
							recommendations: (report.recommendations ?? []) as IDataObject[],
							validation: (report.validation ?? null) as IDataObject | null,
							views,
						},
						binary,
					);
				} else if (resource === 'avatar' && operation === 'generate') {
					const source = this.getNodeParameter('source', i, 'prompt') as string;
					const request =
						source === 'image' ? { imageUrl: text('imageUrl') } : { prompt: text('prompt') };
					const timeoutMs = (this.getNodeParameter('timeoutSeconds', i, 1800) as number) * 1000;
					push(
						asJson(
							await generateAvatar(http, baseUrl, handle, request, {
								timeoutMs,
								sleep,
								idempotencyKey: keyFor(request),
							}),
						),
					);
				} else if (resource === 'job' && operation === 'get') {
					push(asJson(jobOutput(baseUrl, await getJob(http, baseUrl, handle, text('jobId')))));
				} else if (resource === 'asset' && operation === 'getAll') {
					const returnAll = this.getNodeParameter('returnAll', i) as boolean;
					const filters = this.getNodeParameter('filters', i, {}) as {
						kind?: string;
						category?: string;
						tag?: string;
					};
					const assets = await searchAssets(http, baseUrl, {
						query: text('query'),
						kind: filters.kind,
						category: filters.category?.trim(),
						tag: filters.tag?.trim(),
						returnAll,
						limit: returnAll ? 0 : (this.getNodeParameter('limit', i) as number),
					});
					const simplify = this.getNodeParameter('simplify', i, true) as boolean;
					for (const asset of assets)
						push((simplify ? simplifyAsset(baseUrl, asset) : asset) as IDataObject);
				} else if (resource === 'asset' && operation === 'get') {
					const detail = await getAsset(http, baseUrl, text('assetId'));
					const simplify = this.getNodeParameter('simplify', i, true) as boolean;
					push(
						(simplify
							? simplifyAsset(baseUrl, detail.item, detail.links)
							: {
									...detail.item,
									links: detail.links,
									related: detail.related,
									frameworks: detail.frameworks,
								}) as IDataObject,
					);
				} else if (resource === 'asset' && operation === 'getEmbedCode') {
					const detail = await getAsset(http, baseUrl, text('assetId'));
					for (const snippet of embedCode(
						detail,
						this.getNodeParameter('framework', i) as string,
					)) {
						push(snippet as IDataObject);
					}
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`The operation '${operation}' is not known for '${resource}'`,
						{
							itemIndex: i,
						},
					);
				}
			} catch (error) {
				const code = error instanceof ForgeFailure ? error.code : undefined;
				if (this.continueOnFail()) {
					out.push({
						json: { error: (error as Error).message, ...(code ? { code } : {}) },
						pairedItem: { item: i },
					});
					continue;
				}
				throw new NodeOperationError(this.getNode(), error as Error, {
					itemIndex: i,
					...(code ? { description: `three.ws code: ${code}` } : {}),
				});
			}
		}
		return [out];
	}
}

function asJson(output: GenerationOutput): IDataObject {
	return output as unknown as IDataObject;
}
