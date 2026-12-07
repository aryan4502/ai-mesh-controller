<script lang="ts">
  let { name, size = 20 }: { name: string; size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  {#if name === "phone"}<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M10 18.5h4"/>
  {:else if name === "home"}<path d="m3 10 9-7 9 7v10H3z"/><path d="M9 20v-7h6v7"/>
  {:else if name === "link"}<path d="M10 13a5 5 0 0 0 7 .5l3-3a5 5 0 0 0-7-7l-1.5 1.5M14 11a5 5 0 0 0-7-.5l-3 3a5 5 0 0 0 7 7l1.5-1.5"/>
  {:else if name === "display"}<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8m-4-4v4"/>
  {:else if name === "terminal"}<rect x="2" y="3" width="20" height="18" rx="2"/><path d="m6 9 3 3-3 3m6 0h5"/>
  {:else if name === "play"}<path d="m8 5 11 7-11 7z"/>
  {:else if name === "stop"}<rect x="6" y="6" width="12" height="12" rx="2"/>
  {:else if name === "refresh"}<path d="M20 11a8 8 0 1 0-2 6m2 2v-5h-5"/>
  {:else if name === "back"}<path d="m15 5-7 7 7 7"/>
  {:else if name === "recent"}<rect x="3" y="4" width="14" height="14" rx="2"/><path d="M7 21h12a2 2 0 0 0 2-2V8"/>
  {:else if name === "up"}<path d="M4 9v6h4l5 4V5L8 9zm13-1a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>
  {:else if name === "down"}<path d="M4 9v6h4l5 4V5L8 9zm4 0"/><path d="M18 12h4"/>
  {:else if name === "power"}<path d="M12 2v10m-5-7a9 9 0 1 0 10 0"/>
  {:else if name === "settings"}<path d="M10 2h4l.8 2.1 2 .8 2.1-.8 2.8 2.8-.8 2.1.8 2L23 10v4l-2.1.8-.8 2 .8 2.1-2.8 2.8-2.1-.8-2 .8L14 23h-4l-.8-2.1-2-.8-2.1.8-2.8-2.8.8-2.1-.8-2L1 14v-4l2.1-.8.8-2-.8-2.1 2.8-2.8 2.1.8 2-.8z"/><circle cx="12" cy="12" r="3"/>
  {:else if name === "pin"}<path d="m7 3 10 10m-6-9 4-1 6 6-1 4-4 2-3 3-2-2-3 5-2-2 5-3-2-2 3-3z"/>
  {:else if name === "expand"}<path d="M4 10V4h6m4 0h6v6M4 14v6h6m10-6v6h-6"/>
  {:else if name === "collapse"}<path d="M10 4H4v6m16 0V4h-6M4 14v6h6m4 0h6v-6"/>
  {:else if name === "check"}<path d="m4 12 5 5L20 6"/>
  {:else if name === "usb"}<path d="M12 2v17m0-17-3 3m3-3 3 3M7 12h10M7 12v4l2 2m8-6v4l-2 2"/><circle cx="9" cy="18" r="1"/><rect x="14" y="17" width="2" height="2"/>
  {:else if name === "wifi"}<path d="M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M9 16a5 5 0 0 1 6 0"/><circle cx="12" cy="20" r="1" fill="currentColor" stroke="none"/>
  {:else if name === "file"}<path d="M6 2h8l4 4v16H6zM14 2v5h4"/>
  {/if}
</svg>
