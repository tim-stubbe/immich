<script lang="ts">
  import PhotoReview from './PhotoReview.svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
</script>

{#key data.random}
  <PhotoReview random={data.random} />
{/key}
