/**
 * Built-in browser model engine.
 *
 * Runs jobs on the language model that ships with the browser, through the
 * Prompt API (`LanguageModel`): Gemini Nano in Chrome, Aion Instruct in Edge.
 * Unlike WebLLM it needs no WebGPU, no model picker and no download from a
 * CDN; the browser manages the model itself.
 *
 * It exposes the same `engine.chat.completions.create( params )` shape as
 * WebLLM, taking the OpenAI-style payload the PHP bridge builds and returning
 * an OpenAI-style completion, so the worker loop treats both engines alike.
 *
 * What the Prompt API cannot do directly is emulated:
 * - `max_tokens`: the reply is streamed and cut off at an estimated token
 *   count (about four characters per token), with finish_reason "length".
 * - `stop`: the stream is cut at the first stop sequence.
 * - `temperature`: web pages cannot set it, so it is mapped to the closest
 *   `samplingMode`. Browsers that do not know `samplingMode` ignore it.
 * - `top_p` is ignored.
 *
 * The Prompt API is not available in Web Workers, so this runs on the page.
 *
 * Exposed as `window.aiProviderWebllmBuiltin`.
 */
/* global LanguageModel */
( function () {
	const MODEL_ID = 'browser-builtin';
	const CHARS_PER_TOKEN = 4;
	const SESSION_OPTIONS = {
		expectedInputs: [ { type: 'text' } ],
		expectedOutputs: [ { type: 'text' } ],
	};

	function isSupported() {
		return typeof LanguageModel !== 'undefined';
	}

	/**
	 * Whether the model can be used here.
	 *
	 * @return {Promise<string>} "available", "downloadable", "downloading" or "unavailable".
	 */
	async function availability() {
		if ( ! isSupported() ) {
			return 'unavailable';
		}
		try {
			return await LanguageModel.availability( SESSION_OPTIONS );
		} catch {
			return 'unavailable';
		}
	}

	/**
	 * Downloads the model. Must be called from a user gesture (a click).
	 *
	 * @param {Function} onProgress Called with a 0–1 progress fraction.
	 * @return {Promise<void>} Resolves once the model is ready.
	 */
	async function download( onProgress ) {
		const session = await LanguageModel.create( {
			...SESSION_OPTIONS,
			monitor( monitor ) {
				monitor.addEventListener( 'downloadprogress', ( event ) => {
					if ( onProgress ) {
						onProgress( event.loaded );
					}
				} );
			},
		} );
		session.destroy();
	}

	/**
	 * Maps an OpenAI-style temperature (0–2) to the nearest sampling mode.
	 *
	 * @param {number} temperature The requested temperature.
	 * @return {string} A Prompt API samplingMode value.
	 */
	function samplingMode( temperature ) {
		const modes = [
			[ 0.15, 'most-predictable' ],
			[ 0.4, 'predictable' ],
			[ 0.7, 'slightly-predictable' ],
			[ 1.0, 'balanced' ],
			[ 1.3, 'slightly-creative' ],
			[ 1.6, 'creative' ],
		];
		for ( const [ limit, mode ] of modes ) {
			if ( temperature <= limit ) {
				return mode;
			}
		}
		return 'most-creative';
	}

	function estimateTokens( text ) {
		return Math.ceil( text.length / CHARS_PER_TOKEN );
	}

	/**
	 * Reads how much of the context window a session has used.
	 *
	 * Chrome renamed `inputUsage` to `contextUsage`; older builds and
	 * extensions still have the old name.
	 *
	 * @param {Object} session A LanguageModel session.
	 * @return {number|null} Tokens used, or null if the browser does not say.
	 */
	function contextUsage( session ) {
		const used =
			'contextUsage' in session
				? session.contextUsage
				: session.inputUsage;
		return typeof used === 'number' ? used : null;
	}

	async function measure( session, text ) {
		try {
			if ( typeof session.measureContextUsage === 'function' ) {
				return await session.measureContextUsage( text );
			}
			if ( typeof session.measureInputUsage === 'function' ) {
				return await session.measureInputUsage( text );
			}
		} catch {}
		return estimateTokens( text );
	}

	/**
	 * Splits OpenAI-style messages into the session's initial prompts and the
	 * final user message to send.
	 *
	 * @param {Array} messages OpenAI-style chat messages.
	 * @return {{initialPrompts: Array, input: string}} The split.
	 */
	function splitMessages( messages ) {
		const system = [];
		const turns = [];

		for ( const message of messages || [] ) {
			const content =
				typeof message.content === 'string' ? message.content : '';
			if ( message.role === 'system' ) {
				system.push( content );
			} else {
				turns.push( {
					role: message.role === 'assistant' ? 'assistant' : 'user',
					content,
				} );
			}
		}

		let input = '';
		if ( turns.length && turns[ turns.length - 1 ].role === 'user' ) {
			input = turns.pop().content;
		}

		const initialPrompts = system.length
			? [ { role: 'system', content: system.join( '\n\n' ) }, ...turns ]
			: turns;

		return { initialPrompts, input };
	}

	/**
	 * Builds the responseConstraint for a JSON response_format, if any.
	 *
	 * @param {Object} responseFormat The OpenAI-style response_format.
	 * @return {Object|undefined} A JSON Schema, or undefined for plain text.
	 */
	function responseConstraint( responseFormat ) {
		if ( ! responseFormat || responseFormat.type !== 'json_object' ) {
			return undefined;
		}
		let schema = responseFormat.schema;
		if ( typeof schema === 'string' ) {
			try {
				schema = JSON.parse( schema );
			} catch {
				schema = null;
			}
		}
		return schema && typeof schema === 'object'
			? schema
			: { type: 'object' };
	}

	/**
	 * Finds the earliest stop sequence in the text.
	 *
	 * @param {string}   text The text so far.
	 * @param {string[]} stop The stop sequences.
	 * @return {number} The index to cut at, or -1.
	 */
	function stopIndex( text, stop ) {
		let index = -1;
		for ( const sequence of stop ) {
			const found = sequence ? text.indexOf( sequence ) : -1;
			if ( found !== -1 && ( index === -1 || found < index ) ) {
				index = found;
			}
		}
		return index;
	}

	/**
	 * Runs one OpenAI-style chat completion on the built-in model.
	 *
	 * @param {Object} params OpenAI-style chat completion parameters.
	 * @return {Promise<Object>} An OpenAI-style chat completion.
	 */
	async function complete( params ) {
		if ( ! isSupported() ) {
			throw new Error(
				'This browser has no built-in language model (Prompt API).'
			);
		}

		const { initialPrompts, input } = splitMessages( params.messages );
		const createOptions = { ...SESSION_OPTIONS, initialPrompts };
		if ( typeof params.temperature === 'number' ) {
			createOptions.samplingMode = samplingMode( params.temperature );
		}

		const session = await LanguageModel.create( createOptions );
		const controller = new AbortController();

		try {
			const before = contextUsage( session );
			const inputTokens = await measure( session, input );

			const promptOptions = { signal: controller.signal };
			const constraint = responseConstraint( params.response_format );
			if ( constraint ) {
				promptOptions.responseConstraint = constraint;
			}

			let stop = [];
			if ( Array.isArray( params.stop ) ) {
				stop = params.stop;
			} else if ( typeof params.stop === 'string' ) {
				stop = [ params.stop ];
			}
			const maxTokens =
				typeof params.max_tokens === 'number' && params.max_tokens > 0
					? params.max_tokens
					: null;

			let text = '';
			let finishReason = 'stop';
			let cut = false;

			const stream = session.promptStreaming( input, promptOptions );
			for await ( const chunk of stream ) {
				text += chunk;

				const index = stop.length ? stopIndex( text, stop ) : -1;
				if ( index !== -1 ) {
					text = text.slice( 0, index );
					cut = true;
					break;
				}

				if ( maxTokens && estimateTokens( text ) >= maxTokens ) {
					text = text.slice( 0, maxTokens * CHARS_PER_TOKEN );
					finishReason = 'length';
					cut = true;
					break;
				}
			}
			if ( cut ) {
				controller.abort();
			}

			const promptTokens = ( before || 0 ) + inputTokens;
			const after = contextUsage( session );
			const completionTokens =
				! cut && after !== null && after >= promptTokens
					? after - promptTokens
					: estimateTokens( text );

			return {
				id: 'builtin-' + Date.now(),
				object: 'chat.completion',
				created: Math.floor( Date.now() / 1000 ),
				model: MODEL_ID,
				choices: [
					{
						index: 0,
						message: { role: 'assistant', content: text },
						finish_reason: finishReason,
					},
				],
				usage: {
					prompt_tokens: promptTokens,
					completion_tokens: completionTokens,
					total_tokens: promptTokens + completionTokens,
				},
			};
		} finally {
			session.destroy();
		}
	}

	window.aiProviderWebllmBuiltin = {
		MODEL_ID,
		isSupported,
		availability,
		download,
		complete,
		engine: { chat: { completions: { create: complete } } },
	};
} )();
