/**
 * Host page for running the plugin in WordPress Playground with a real model.
 *
 * Boots Playground in an iframe, installs the plugin, and answers the plugin's
 * `post_message_to_js()` calls (see src/Bridge/PlaygroundBridge.php) by running
 * the model here, in this page:
 *
 * - the browser's built-in model through the Prompt API (builtin-engine.js), or
 * - a WebLLM model over WebGPU, loaded on first use.
 *
 * It runs here because inside Playground, WordPress's own pages come from a
 * separate origin that the Prompt API is not delegated to, and PHP runs in a
 * Web Worker, where the Prompt API does not exist at all.
 *
 * URL parameters:
 * - `model`: the model to select. Default `browser-builtin`.
 * - `plugin-zip`: URL of a plugin zip to install, e.g. for local testing. It
 *   is fetched by this page, so it must be same-origin or allow CORS.
 * - `repo` and `ref`: the git repository and branch to install the plugin
 *   from when no zip is given. Default this repository's `main` branch.
 */
// eslint-disable-next-line import/no-unresolved
import { startPlaygroundWeb } from 'https://playground.wordpress.net/client/index.js';

const MESSAGE_TYPE = 'ai-provider-webllm';
const WEBLLM_URL = 'https://esm.run/@mlc-ai/web-llm@0.2.84';

const builtin = window.aiProviderWebllmBuiltin;
const params = new URLSearchParams( window.location.search );
const model = params.get( 'model' ) || builtin.MODEL_ID;

const statusEl = document.getElementById( 'status' );
const downloadButton = document.getElementById( 'download' );
const runButton = document.getElementById( 'run' );
const promptInput = document.getElementById( 'prompt' );
const output = document.getElementById( 'output' );

function setStatus( text ) {
	statusEl.textContent = text;
}

/**
 * Where to install the plugin from.
 *
 * A `plugin-zip` is fetched by this page and handed over as bytes, so a zip
 * served from localhost works: Playground fetching it itself would be a
 * cross-origin request to the local network.
 *
 * @return {Promise<Object>} A Blueprint resource reference.
 */
async function pluginData() {
	const zip = params.get( 'plugin-zip' );
	if ( zip ) {
		const response = await fetch( zip );
		if ( ! response.ok ) {
			throw new Error( `Could not fetch ${ zip }: ${ response.status }` );
		}
		return {
			resource: 'literal',
			name: 'ai-provider-for-webllm.zip',
			contents: new Uint8Array( await response.arrayBuffer() ),
		};
	}
	return {
		resource: 'git:directory',
		url:
			params.get( 'repo' ) ||
			'https://github.com/ProgressPlanner/ai-provider-for-webllm',
		ref: params.get( 'ref' ) || 'main',
	};
}

let webllmEngine = null;
let webllmModel = '';

/**
 * Runs a job from PHP and returns the OpenAI-style completion.
 *
 * @param {Object} payload The OpenAI-style payload the plugin built.
 * @return {Promise<Object>} The completion.
 */
async function complete( payload ) {
	const { model: jobModel, ...request } = payload || {};

	if ( jobModel === builtin.MODEL_ID ) {
		return builtin.complete( request );
	}

	if ( ! webllmEngine || webllmModel !== jobModel ) {
		const webllm = await import( WEBLLM_URL );
		webllmEngine = await webllm.CreateMLCEngine( jobModel, {
			initProgressCallback: ( report ) =>
				setStatus(
					`Loading ${ jobModel }… ${ Math.round(
						( report.progress || 0 ) * 100
					) }%`
				),
		} );
		webllmModel = jobModel;
		setStatus( `${ jobModel } loaded.` );
	}

	return webllmEngine.chat.completions.create( request );
}

/**
 * Answers one message from PHP.
 *
 * @param {string} data The JSON message from post_message_to_js().
 * @return {Promise<string|undefined>} The JSON reply, or undefined for messages that are not ours.
 */
async function onMessage( data ) {
	let message;
	try {
		message = JSON.parse( data );
	} catch {
		return undefined;
	}
	if ( ! message || message.type !== MESSAGE_TYPE ) {
		// Not ours: let other listeners answer.
		return undefined;
	}

	try {
		if ( message.action === 'ping' ) {
			return JSON.stringify( {
				ok: true,
				builtin: await builtin.availability(),
				webgpu: 'gpu' in navigator,
			} );
		}
		if ( message.action === 'complete' ) {
			return JSON.stringify( {
				ok: true,
				result: await complete( message.payload ),
			} );
		}
		return JSON.stringify( { ok: false, error: 'Unknown action.' } );
	} catch ( error ) {
		return JSON.stringify( {
			ok: false,
			error: ( error && error.message ) || String( error ),
		} );
	}
}

async function showBuiltinState() {
	if ( model !== builtin.MODEL_ID ) {
		return;
	}
	const state = await builtin.availability();
	const text = {
		available: 'The browser built-in model is ready.',
		downloadable:
			'The browser built-in model needs downloading before PHP can use it.',
		downloading: 'The browser is downloading its built-in model…',
		unavailable:
			'This browser has no built-in model (Prompt API). Try desktop Chrome, or Edge with the Prompt API flag.',
	}[ state ];
	setStatus( text || state );
	downloadButton.hidden = state !== 'downloadable';
}

downloadButton.addEventListener( 'click', () => {
	downloadButton.disabled = true;
	// Called straight from the click, as the Prompt API requires a user gesture.
	builtin
		.download( ( loaded ) =>
			setStatus( `Downloading… ${ Math.round( loaded * 100 ) }%` )
		)
		.catch( ( error ) =>
			setStatus( `Download failed: ${ error.message }` )
		)
		.finally( () => {
			downloadButton.disabled = false;
			showBuiltinState();
		} );
} );

const client = await startPlaygroundWeb( {
	iframe: document.getElementById( 'wp' ),
	remoteUrl: 'https://playground.wordpress.net/remote.html',
	blueprint: {
		$schema: 'https://playground.wordpress.net/blueprint-schema.json',
		preferredVersions: { php: '8.3', wp: 'latest' },
		landingPage: '/wp-admin/options-general.php?page=ai-provider-webllm',
		login: true,
		steps: [
			{
				step: 'installPlugin',
				pluginData: await pluginData(),
				options: { activate: true },
			},
			{
				step: 'setSiteOptions',
				options: { ai_provider_webllm_model: model },
			},
		],
	},
} );

await client.onMessage( onMessage );
// Handy for debugging from the console.
window.playgroundClient = client;
runButton.disabled = false;
await showBuiltinState();

// Runs a prompt through PHP's AI Client, which calls back into this page.
runButton.addEventListener( 'click', async () => {
	runButton.disabled = true;
	output.textContent = 'Running wp_ai_client_prompt() in PHP…';
	const prompt = btoa(
		String.fromCharCode( ...new TextEncoder().encode( promptInput.value ) )
	);
	try {
		const response = await client.run( {
			code: `<?php
require '/wordpress/wp-load.php';
$result = wp_ai_client_prompt( base64_decode( '${ prompt }' ) )
	->using_provider( 'webllm' )
	->generate_text();
echo is_wp_error( $result ) ? 'Error: ' . $result->get_error_message() : $result;`,
		} );
		output.textContent = response.text || '(empty response)';
	} catch ( error ) {
		output.textContent = `Error: ${ error.message }`;
	} finally {
		runButton.disabled = false;
	}
} );
