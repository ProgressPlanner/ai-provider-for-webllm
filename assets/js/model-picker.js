/**
 * Settings > WebLLM model picker.
 *
 * A searchable (type-to-filter) model selector built with the WordPress
 * ComboboxControl. The model list is read live from WebLLM's own
 * `prebuiltAppConfig.model_list` (via dynamic import of the package), so nothing
 * about the available models is hardcoded in PHP. The chosen `model_id` is mirrored
 * into a hidden input so the standard Settings API form saves it.
 *
 * Buildless on purpose: uses the registered `wp-element` / `wp-components` globals
 * (no JSX / webpack). web-llm is pulled with a pinned dynamic import;
 * the same package will power inference, so this also primes its cache.
 *
 * @param {Object} wp WordPress browser globals.
 */
( function ( wp ) {
	if (
		! wp ||
		! wp.element ||
		! wp.components ||
		! wp.components.ComboboxControl
	) {
		return;
	}

	const {
		createElement: el,
		useState,
		useEffect,
		createRoot,
		render,
	} = wp.element;
	const { ComboboxControl, Button } = wp.components;
	const { __, sprintf } = wp.i18n;
	const builtin = window.aiProviderWebllmBuiltin;
	const BUILTIN_OPTION = builtin
		? {
				value: builtin.MODEL_ID,
				label: __(
					'Browser built-in model (Gemini Nano in Chrome, Aion in Edge) — no WebGPU or download from WebLLM',
					'ai-provider-for-webllm'
				),
			}
		: null;

	/**
	 * Adds the built-in model option to the top of a list.
	 *
	 * @param {Array} list ComboboxControl options.
	 * @return {Array} The options, built-in first.
	 */
	function withBuiltin( list ) {
		if ( ! BUILTIN_OPTION ) {
			return list;
		}
		return [
			BUILTIN_OPTION,
			...list.filter( ( o ) => o.value !== BUILTIN_OPTION.value ),
		];
	}

	const BUILTIN_STATES = {
		available: __(
			'Ready: the built-in model is available in this browser.',
			'ai-provider-for-webllm'
		),
		downloadable: __(
			'This browser supports a built-in model, but it has not been downloaded yet.',
			'ai-provider-for-webllm'
		),
		downloading: __(
			'The browser is downloading its built-in model…',
			'ai-provider-for-webllm'
		),
		unavailable: __(
			'This browser has no built-in model. Try a recent desktop Chrome, or Edge with the Prompt API enabled.',
			'ai-provider-for-webllm'
		),
	};

	/**
	 * Shows whether this browser can run the built-in model, with a download button.
	 *
	 * @return {Object} The element.
	 */
	function BuiltinStatus() {
		const [ state, setState ] = useState( null );
		const [ progress, setProgress ] = useState( null );
		const [ error, setError ] = useState( '' );

		useEffect( () => {
			builtin.availability().then( setState );
		}, [] );

		function onDownload() {
			setError( '' );
			setState( 'downloading' );
			// Called straight from the click, as the Prompt API requires a user gesture.
			builtin
				.download( ( loaded ) => setProgress( loaded ) )
				.then( () => builtin.availability() )
				.then( setState )
				.catch( ( e ) => {
					setError( ( e && e.message ) || String( e ) );
					builtin.availability().then( setState );
				} );
		}

		let text = state
			? BUILTIN_STATES[ state ] || state
			: __( 'Checking this browser…', 'ai-provider-for-webllm' );
		if ( state === 'downloading' && progress !== null ) {
			text +=
				' ' +
				sprintf(
					/* translators: %d: download progress percentage. */
					__( '%d%%', 'ai-provider-for-webllm' ),
					Math.round( progress * 100 )
				);
		}

		return el(
			'div',
			{ className: 'ai-provider-webllm-builtin-status' },
			el( 'p', { className: 'description' }, text ),
			error ? el( 'p', { className: 'description' }, error ) : null,
			state === 'downloadable'
				? el(
						Button,
						{ variant: 'secondary', onClick: onDownload },
						__(
							'Download the built-in model',
							'ai-provider-for-webllm'
						)
					)
				: null
		);
	}

	const mount = document.getElementById( 'ai-provider-webllm-model-picker' );
	const input = document.getElementById( 'ai_provider_webllm_model_input' );

	if ( ! mount || ! input ) {
		return;
	}

	const initial = mount.dataset.selected || '';

	/**
	 * Maps a WebLLM model_list entry to a ComboboxControl option.
	 *
	 * @param {Object} model A `prebuiltAppConfig.model_list` entry.
	 * @return {{value: string, label: string}} The option.
	 */
	function toOption( model ) {
		let label = model.id;
		if ( model.vram > 0 ) {
			label +=
				' — ' +
				sprintf(
					/* translators: %s: approximate model size in gigabytes. */
					__( '≈%s GB', 'ai-provider-for-webllm' ),
					( model.vram / 1024 ).toFixed( 1 )
				);
		}
		if ( model.low ) {
			label +=
				' · ' +
				__( 'runs on low-end devices', 'ai-provider-for-webllm' );
		}
		return { value: model.id, label };
	}

	function ModelPicker() {
		const [ value, setValue ] = useState( initial );
		const [ options, setOptions ] = useState(
			withBuiltin( initial ? [ { value: initial, label: initial } ] : [] )
		);
		const [ loading, setLoading ] = useState( true );

		// Load WebLLM's real catalogue once.
		useEffect( () => {
			let active = true;

			// eslint-disable-next-line import/no-unresolved
			import( 'https://esm.run/@mlc-ai/web-llm@0.2.84' )
				.then( ( mod ) => {
					if ( ! active ) {
						return;
					}

					const list = (
						( mod.prebuiltAppConfig &&
							mod.prebuiltAppConfig.model_list ) ||
						[]
					)
						// Drop embedding models — this is a text-generation provider.
						.filter(
							( m ) => m.model_id && ! /embed/i.test( m.model_id )
						)
						.map( ( m ) => ( {
							id: m.model_id,
							vram: Number( m.vram_required_MB ) || 0,
							low: !! m.low_resource_required,
						} ) )
						.sort( ( a, b ) => a.vram - b.vram )
						.map( toOption );

					// Keep the saved model selectable even if it left the catalogue.
					if (
						initial &&
						! (
							BUILTIN_OPTION && initial === BUILTIN_OPTION.value
						) &&
						! list.some( ( o ) => o.value === initial )
					) {
						list.unshift( {
							value: initial,
							label:
								initial +
								' ' +
								__( '(saved)', 'ai-provider-for-webllm' ),
						} );
					}

					let nextOptions = list;
					if ( ! nextOptions.length && initial ) {
						nextOptions = [ { value: initial, label: initial } ];
					}
					setOptions( withBuiltin( nextOptions ) );
					setLoading( false );
				} )
				.catch( ( error ) => {
					if ( ! active ) {
						return;
					}
					// eslint-disable-next-line no-console
					console.error(
						'WebLLM: could not load the model catalogue.',
						error
					);
					setLoading( false );
				} );

			return () => {
				active = false;
			};
		}, [] );

		// Mirror the selection into the hidden field the settings form submits.
		useEffect( () => {
			input.value = value || '';
		}, [ value ] );

		const picker = el( ComboboxControl, {
			label: __( 'Active model', 'ai-provider-for-webllm' ),
			hideLabelFromVision: true,
			value,
			options,
			onChange: ( next ) => setValue( next || '' ),
			help: loading
				? __( 'Loading models from WebLLM…', 'ai-provider-for-webllm' )
				: undefined,
			allowReset: false,
			// ComboboxControl forwards `className` (not `style`) to its root, so the
			// white input background is applied via CSS on this class — see model-picker.css.
			className: 'ai-provider-webllm-combobox',
			__next40pxDefaultSize: true,
			__nextHasNoMarginBottom: true,
		} );

		if ( ! BUILTIN_OPTION || value !== BUILTIN_OPTION.value ) {
			return picker;
		}

		return el( 'div', null, picker, el( BuiltinStatus ) );
	}

	const element = el( ModelPicker );

	if ( typeof createRoot === 'function' ) {
		createRoot( mount ).render( element );
	} else {
		render( element, mount );
	}
} )( window.wp );
