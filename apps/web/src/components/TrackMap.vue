<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from "vue";
import {
  Map,
  LngLatBounds,
  setWorkerUrl,
  type GeoJSONSource,
} from "maplibre-gl";
import mapWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { displayTrack, type LngLat } from "../../../../packages/shared/src";
setWorkerUrl(mapWorkerUrl);
const props = defineProps<{
  coordinates?: LngLat[];
  segments?: LngLat[][];
  tracks?: LngLat[][][];
  compactAttribution?: boolean;
  tileUrl: string;
}>();
const element = ref<HTMLElement | null>(null),
  error = ref("");
let map: Map | undefined;
const geometry = computed(() =>
  displayTrack(
    (
      props.tracks?.flat() ||
      props.segments || [props.coordinates || []]
    ).filter((s) => s.length >= 2),
  ),
);
function data() {
  return {
    type: "FeatureCollection" as const,
    features: geometry.value.segments.length
      ? [
          {
            type: "Feature" as const,
            geometry: {
              type: "MultiLineString" as const,
              coordinates: geometry.value.segments,
            },
            properties: {},
          },
        ]
      : [],
  };
}
function update() {
  if (!map?.isStyleLoaded()) return;
  (map.getSource("track") as GeoJSONSource | undefined)?.setData(data());
  const bbox = geometry.value.bounds;
  if (bbox)
    map.fitBounds(
      new LngLatBounds(
        [bbox.west, bbox.south],
        [bbox.east + (bbox.crossesAntimeridian ? 360 : 0), bbox.north],
      ),
      { padding: 35, duration: 0, maxZoom: 16 },
    );
}
onMounted(() => {
  if (!element.value) return;
  try {
    const tile = new URL(props.tileUrl);
    if (tile.protocol !== "https:") throw new Error();
    const bbox = geometry.value.bounds;
    map = new Map({
      container: element.value,
      attributionControl: props.compactAttribution ? { compact: true } : false,
      bounds: bbox
        ? new LngLatBounds(
            [bbox.west, bbox.south],
            [bbox.east + (bbox.crossesAntimeridian ? 360 : 0), bbox.north],
          )
        : undefined,
      fitBoundsOptions: { padding: 35, duration: 0, maxZoom: 16 },
      transformRequest: (url, resourceType) =>
        resourceType === "Tile" && new URL(url).origin === tile.origin
          ? { url, referrerPolicy: "strict-origin" }
          : { url },
      style: {
        version: 8,
        sources: {
          osm: {
            type: "raster",
            tiles: [props.tileUrl],
            tileSize: 256,
            attribution:
              '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>',
          },
          track: { type: "geojson", data: data() },
        },
        layers: [
          { id: "osm", type: "raster", source: "osm" },
          {
            id: "track",
            type: "line",
            source: "track",
            paint: {
              "line-color": getComputedStyle(document.documentElement)
                .getPropertyValue("--primary-600")
                .trim(),
              "line-width": 3,
              "line-opacity": 0.8,
            },
          },
        ],
      },
    });
    map.on("load", update);
    map.on("error", (event) => {
      error.value =
        "sourceId" in event && event.sourceId === "osm"
          ? "底图暂不可用，轨迹仍可查看"
          : "地图暂不可用";
    });
  } catch {
    error.value = "地图暂不可用";
  }
});
watch(geometry, update);
onBeforeUnmount(() => {
  map?.remove();
  map = undefined;
});
</script>
<template>
  <div class="map-panel">
    <div ref="element" class="track-map" aria-label="运动轨迹地图" />
    <p v-if="!geometry.segments.length" class="chart-empty">暂无轨迹</p>
    <p v-if="error" class="map-error" role="status">{{ error }}</p>
  </div>
</template>
