<script lang="ts">
	import { MediaQuery } from 'svelte/reactivity';

	import { helpOpen } from '#lib/stores/preferences.js';

	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import * as Kbd from '#lib/components/ui/kbd/index.js';

	const smallerDesktop = new MediaQuery('min-width: 640px');

	// The settings pane, group by group and in its order
	const settingsHelp: { title: string; items: [name: string, text: string][] }[] = [
		{
			title: 'Map',
			items: [
				['Theme', 'Light, dark, or following the device.'],
				[
					'Globe and terrain',
					'Globe projection, hillshade, and 3D terrain, which builds on the hillshade.'
				],
				[
					'Clip water',
					'Covers the oceans, for variables that only mean something on land, like soil temperature.'
				],
				[
					'Domain borders',
					'Outlines where each model of a seamless domain takes over. Only listed while a seamless domain is selected.'
				],
				[
					'Basemap',
					'What the weather is drawn over: the plain map, or aerial and satellite imagery. Either fades with the opacity slider; the imagery keeps borders and labels on top unless they are switched off.'
				]
			]
		},
		{
			title: 'Weather',
			items: [
				['Raster opacity', 'How strongly the weather covers the basemap.'],
				['Grid points', 'Marks every grid point of the model with an orange dot.'],
				[
					'Interpolation',
					'How values are sampled between grid points, from Nearest to Monotone, each with its approximate render cost. Colour blending fades between the colours of the scale instead of drawing hard bands.'
				],
				[
					'Arrows',
					'How wind, waves and currents show their direction: plain arrows, wind barbs (half barb 5 knots, full barb 10, pennant 50) or an animated flow, with their size, spacing, opacity and animation. Whether a variable draws them is set in the chart editor.'
				],
				[
					'Contours',
					'Interval of the contour lines: a fixed step, or the breakpoints of the colour scale. Whether a variable draws them is set in the chart editor.'
				]
			]
		},
		{
			title: 'Display',
			items: [
				['Units', 'Temperature, distance, precipitation and wind speed.'],
				[
					'Popup',
					'The value under the pointer: on or off, following the mouse or staying where it is dragged (desktop), and an orange outline of the grid cell the value is read from.'
				]
			]
		},
		{
			title: 'Advanced',
			items: [
				[
					'Rendering',
					'Auto, GPU or CPU. GPU draws rasters, arrows, contour lines and the animated flow as WebGL layers; CPU renders everything as tiles. Auto takes the GPU unless the browser renders WebGL in software.'
				],
				[
					'Blend between time steps',
					'Only with GPU rendering. Morphs one time step into the next; switched off, the map snaps once the new step has loaded.'
				],
				[
					'Tile size',
					'Only with CPU rendering. Pixel size of the generated tiles, 512 by default. Smaller tiles render faster; larger ones look smoother and take longer.'
				],
				[
					'Cache',
					'Largest size of the local data cache and of the GPU texture cache. Applied after a reload.'
				],
				[
					'Data endpoint',
					'The server the weather data is requested from, optionally a custom one; whether to switch to S3 when rate limited and whether reaching the limits is announced.'
				],
				['Reset', 'Resets every stored setting and clears the URL parameters.']
			]
		}
	];
</script>

<Dialog.Root bind:open={$helpOpen}>
	<Dialog.Content
		class="z-90 bg-glass/80 backdrop-blur-sm shaded-md min-h-1/4 max-h-[90vh] flex flex-col gap-0 overflow-hidden p-0 border-none"
	>
		<!-- Only the sections scroll: the title and the close button in the
		     corner of the dialog stay where they are -->
		<Dialog.Header class="px-6 pt-6 pb-4">
			<Dialog.Title class="text-2xl">Help</Dialog.Title>
		</Dialog.Header>
		<div class="grid min-h-0 gap-4 overflow-y-auto overscroll-contain px-6 pb-18">
			{#if smallerDesktop.current}
				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<div class="flex flex-col">
						<div class="flex items-center mb-2 gap-1.25 -ml-0.5">
							<svg
								xmlns="http://www.w3.org/2000/svg"
								opacity="0.75"
								stroke-width="1.75"
								width="23"
								height="23"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-linecap="round"
								stroke-linejoin="round"
								class="lucide lucide-calendar-off-icon lucide-calendar-off"
								><path d="M16 14v2.2l1.6 1"></path><path d="M16 2v4"></path><path
									d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5"
								></path><path d="M3 10h5"></path><path d="M8 2v4"></path><circle
									cx="16"
									cy="16"
									r="6"
								></circle></svg
							>
							<h2 class="text-lg font-bold">Time Selector</h2>
						</div>
						<div class="flex flex-col gap-1">
							<div class="flex items-center gap-2">
								<Kbd.Root>↓</Kbd.Root> Previous Day
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>↑</Kbd.Root> Next Day
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>←</Kbd.Root> Previous Hour
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>→</Kbd.Root> Next Hour
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>c</Kbd.Root> Jump to Current Time
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>m</Kbd.Root> Lock Model Run
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>n</Kbd.Root> Latest Model Run
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>space</Kbd.Root> Play / Pause the Animation
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>f</Kbd.Root> Fold the Controls Away (narrow screens)
							</div>
							<div class="mt-3 flex items-center gap-2">
								<Kbd.Root>ctrl</Kbd.Root> +
								<Kbd.Root>←</Kbd.Root> Previous Model Run
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>ctrl</Kbd.Root> +
								<Kbd.Root>→</Kbd.Root> Next Model Run
							</div>
						</div>
					</div>

					<div>
						<div class="flex items-center mb-2 gap-1.25 -ml-0.5">
							<svg
								xmlns="http://www.w3.org/2000/svg"
								opacity="0.75"
								stroke-width="1.75"
								width="24"
								height="24"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-linecap="round"
								stroke-linejoin="round"
								class="lucide lucide-variable-icon lucide-variable"
								><path d="M8 21s-4-3-4-9 4-9 4-9"></path><path d="M16 3s4 3 4 9-4 9-4 9"
								></path><line x1="15" x2="9" y1="9" y2="15"></line><line
									x1="9"
									x2="15"
									y1="9"
									y2="15"
								></line></svg
							>
							<h2 class="text-lg font-bold">Variables</h2>
						</div>
						<div class="flex flex-col gap-1">
							<div class="flex items-center gap-2">
								<Kbd.Root>d</Kbd.Root> Domain Selection
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>v</Kbd.Root> Open Panel &amp; Search
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>a</Kbd.Root> Add Variable to Chart
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>l</Kbd.Root> Level Selection
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>esc</Kbd.Root> Close Panel
							</div>
						</div>

						<div class="flex items-center mb-2 gap-1.25 mt-6">
							<h2 class="text-lg font-bold">General</h2>
						</div>
						<div class="flex flex-col gap-1">
							<div class="flex items-center gap-2">
								<Kbd.Root>h</Kbd.Root> Show / Hide this Help
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>s</Kbd.Root> Show / Hide the Settings
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>t</Kbd.Root> Theme: Light / System / Dark
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>o</Kbd.Root> Globe On / Off
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>r</Kbd.Root> Hillshade On / Off
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>x</Kbd.Root> Compare Domains On / Off
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>p</Kbd.Root> Popup mode: Follows mouse / Draggable / Off
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>g</Kbd.Root> Grid cell highlight On / Off
							</div>
							<div class="flex items-center gap-2">
								<Kbd.Root>esc</Kbd.Root> Dismiss Popup &amp; Toasts
							</div>
						</div>
					</div>
				</div>
			{/if}
			<div>
				<div class="flex items-center mb-2 gap-1.5 -ml-0.5">
					<svg
						xmlns="http://www.w3.org/2000/svg"
						width="23"
						height="23"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						opacity="0.75"
						stroke-width="1.75"
						stroke-linecap="round"
						stroke-linejoin="round"
						class="lucide lucide-toggle-left-icon lucide-toggle-left"
						><circle cx="9" cy="12" r="3" /><rect width="20" height="14" x="2" y="5" rx="7" /></svg
					>
					<h2 class="text-lg font-bold">Buttons</h2>
				</div>
				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<div class="flex flex-col gap-3">
						<div class="flex items-center gap-2">
							<div class="maplibregl-ctrl maplibregl-ctrl-group">
								<button
									class="maplibregl-ctrl-zoom-in"
									type="button"
									title="Zoom in"
									aria-label="Explanation Zoom in"
									aria-disabled="false"
									><span class="maplibregl-ctrl-icon" aria-hidden="true"></span></button
								><button
									class="maplibregl-ctrl-zoom-out"
									type="button"
									title="Zoom out"
									aria-label="Explanation Zoom out"
									aria-disabled="false"
									><span class="maplibregl-ctrl-icon" aria-hidden="true"></span></button
								><button
									class="maplibregl-ctrl-compass"
									type="button"
									title="Reset bearing to north"
									aria-label="Explanation Reset bearing to north"
									><span
										class="maplibregl-ctrl-icon"
										aria-hidden="true"
										style="transform: scale(1) rotateZ(0deg) rotateX(0deg) rotateZ(0deg);"
									></span></button
								>
							</div>
							<div class="flex flex-col gap-1.75">
								<div class="truncate">Zoom in</div>
								<div class="truncate">Zoom out</div>
								<div class="truncate">Reset tilt / rotation</div>
							</div>
						</div>

						<div class="flex items-center gap-2">
							<div title="Search location" class="maplibregl-ctrl maplibregl-ctrl-group">
								<button
									aria-label="Explanation Search Location Button"
									style="display:flex;justify-content:center;align-items:center;"
								>
									<svg
										xmlns="http://www.w3.org/2000/svg"
										opacity="0.75"
										stroke-width="1.2"
										width="24"
										height="24"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										stroke-linecap="round"
										stroke-linejoin="round"
										class="lucide lucide-search-icon lucide-search"
										><path d="m21 21-4.34-4.34"></path><circle cx="11" cy="11" r="8"></circle></svg
									>
								</button>
							</div>
							<div class="truncate">Search Location / My Position</div>
						</div>
					</div>
					<div class="flex flex-col gap-3">
						<div class="flex items-center gap-2">
							<div title="Settings" class="maplibregl-ctrl maplibregl-ctrl-group">
								<button
									style="display:flex;justify-content:center;align-items:center;"
									aria-label="Explanation Settings Button"
								>
									<svg
										xmlns="http://www.w3.org/2000/svg"
										opacity="0.75"
										width="24"
										height="24"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										stroke-width="1.2"
										stroke-linecap="round"
										stroke-linejoin="round"
										class="lucide lucide-settings-icon lucide-settings"
										><path
											d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
										></path><circle cx="12" cy="12" r="3"></circle></svg
									>
								</button>
							</div>
							<div class="truncate">Settings: Theme, Globe, Hillshade, 3D Terrain and more</div>
						</div>
						<div class="flex items-center gap-2">
							<div class="maplibregl-ctrl maplibregl-ctrl-group" title="Clipping">
								<button
									style="display:flex;justify-content:center;align-items:center;"
									aria-label="Explanation Clipping Button"
								>
									<svg
										xmlns="http://www.w3.org/2000/svg"
										opacity="0.75"
										stroke-width="1.2"
										width="24"
										height="24"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										stroke-linecap="round"
										stroke-linejoin="round"
										class="lucide lucide-scissors-icon lucide-scissors"
										><circle cx="6" cy="6" r="3" /><path d="M8.12 8.12 12 12" /><path
											d="M20 4 8.12 15.88"
										/><circle cx="6" cy="18" r="3" /><path d="M14.8 14.8 20 20" /></svg
									>
								</button>
							</div>
							<div class="truncate">Clipping Panel</div>
						</div>

						<div class="flex items-center gap-2">
							<div class="maplibregl-ctrl maplibregl-ctrl-group" title="Compare domains">
								<button
									style="display:flex;justify-content:center;align-items:center;"
									aria-label="Explanation Compare Button"
								>
									<svg
										xmlns="http://www.w3.org/2000/svg"
										opacity="0.75"
										stroke-width="1.2"
										width="24"
										height="24"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										stroke-linecap="round"
										stroke-linejoin="round"
										class="lucide lucide-columns-2-icon lucide-columns-2"
										><rect width="18" height="18" x="3" y="3" rx="2" /><path d="M12 3v18" /></svg
									>
								</button>
							</div>
							<div class="truncate">Compare Domains</div>
						</div>

						<div class="flex items-center gap-2">
							<button
								class="bg-glass/80 hover:bg-glass flex h-7.25 w-7.25 cursor-pointer items-center rounded p-0"
								aria-label="Hide Variable Selection"
								><svg
									opacity="0.75"
									xmlns="http://www.w3.org/2000/svg"
									width="17"
									height="17"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="2"
									stroke-linecap="round"
									stroke-linejoin="round"
									class="lucide lucide-chevron-left-icon lucide-chevron-left -mr-1.25"
									><path d="m9 18 6-6-6-6" /></svg
								>
								<svg
									xmlns="http://www.w3.org/2000/svg"
									opacity="0.65"
									stroke-width="1.75"
									width="24"
									height="24"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-linecap="round"
									stroke-linejoin="round"
									class="lucide lucide-variable-icon lucide-variable"
									><path d="M8 21s-4-3-4-9 4-9 4-9"></path><path d="M16 3s4 3 4 9-4 9-4 9"
									></path><line x1="15" x2="9" y1="9" y2="15"></line><line
										x1="9"
										x2="15"
										y1="9"
										y2="15"
									></line></svg
								></button
							>
							<div class="truncate">Show / Hide Variable Selection</div>
						</div>
					</div>
				</div>
			</div>
			<div>
				<div class="flex mb-2 items-center gap-1.25 -ml-0.5">
					<svg
						xmlns="http://www.w3.org/2000/svg"
						opacity="0.75"
						stroke-width="1.75"
						width="24"
						height="24"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-linecap="round"
						stroke-linejoin="round"
						class="lucide lucide-settings-icon lucide-settings"
						><path
							d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
						></path><circle cx="12" cy="12" r="3"></circle></svg
					>
					<h2 class="text-lg font-bold">Settings</h2>
				</div>
				<div class="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2">
					{#each settingsHelp as group (group.title)}
						<section>
							<h3 class="mb-1.5 text-xs font-semibold tracking-wide uppercase opacity-60">
								{group.title}
							</h3>
							<dl class="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5">
								{#each group.items as [name, text] (name)}
									<dt class="font-bold">{name}</dt>
									<dd>{text}</dd>
								{/each}
							</dl>
						</section>
					{/each}
				</div>
			</div>
			<div>
				<div class="flex items-center mb-2 gap-1.5 -ml-0.5 mt-6">
					<svg
						xmlns="http://www.w3.org/2000/svg"
						width="22"
						height="22"
						viewBox="0 0 24 24"
						fill="currentColor"
						opacity="0.75"
						aria-hidden="true"
					>
						<path
							d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"
						/>
					</svg>
					<h2 class="text-lg font-bold">Open Source</h2>
				</div>
				<div class="flex flex-col gap-2">
					<div>
						<a
							href="https://github.com/open-meteo/maps"
							target="_blank"
							rel="noopener noreferrer"
							class="underline opacity-75 hover:opacity-100">open-meteo/maps</a
						>
						— The source code for this weather map interface. Report issues, suggest features, or contribute
						improvements here.
					</div>
					<div>
						<a
							href="https://github.com/open-meteo/weather-map-layer"
							target="_blank"
							rel="noopener noreferrer"
							class="underline opacity-75 hover:opacity-100">open-meteo/weather-map-layer</a
						>
						— The open protocol and JavaScript library that fetches and renders weather data as interactive
						map tiles. This is the engine powering the visualisations you see on the map.
					</div>
					<div>
						This project is released under the
						<a
							href="https://github.com/open-meteo/maps/blob/main/LICENSE"
							target="_blank"
							rel="noopener noreferrer"
							class="underline opacity-75 hover:opacity-100"
							>GNU General Public License v2 (GPL-2.0)</a
						>.
					</div>
				</div>
			</div>
		</div>
	</Dialog.Content>
</Dialog.Root>
