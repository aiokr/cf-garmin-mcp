<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from "vue";
import { Map, Marker, setWorkerUrl, type GeoJSONSource } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import type { PrivacyZone } from "../../../../packages/shared/src";
setWorkerUrl(workerUrl);
const props = defineProps<{
  latitude: number;
  longitude: number;
  radiusM: number;
  zones: PrivacyZone[];
}>();
const emit = defineEmits<{ pick: [latitude: number, longitude: number] }>();
const element = ref<HTMLElement | null>(null);
const error = ref("");
let map: Map | undefined, marker: Marker | undefined;
function data() {
  const zones = [
    ...props.zones,
    {
      latitude: props.latitude,
      longitude: props.longitude,
      radiusM: props.radiusM,
    },
  ].filter(
    (zone) =>
      Number.isFinite(zone.latitude) &&
      Math.abs(zone.latitude) <= 90 &&
      Number.isFinite(zone.longitude) &&
      Math.abs(zone.longitude) <= 180 &&
      Number.isFinite(zone.radiusM) &&
      zone.radiusM >= 50 &&
      zone.radiusM <= 5000,
  );
  return {
    type: "FeatureCollection" as const,
    features: zones.map((zone) => {
      const rad = Math.PI / 180,
        lat = zone.latitude * rad,
        lon = zone.longitude * rad,
        distance = zone.radiusM / 6371000;
      const coordinates = Array.from({ length: 65 }, (_, i) => {
        const bearing = (i * Math.PI * 2) / 64;
        const y = Math.asin(
          Math.sin(lat) * Math.cos(distance) +
            Math.cos(lat) * Math.sin(distance) * Math.cos(bearing),
        );
        const x =
          lon +
          Math.atan2(
            Math.sin(bearing) * Math.sin(distance) * Math.cos(lat),
            Math.cos(distance) - Math.sin(lat) * Math.sin(y),
          );
        return [x / rad, y / rad];
      });
      return {
        type: "Feature" as const,
        properties: {},
        geometry: { type: "Polygon" as const, coordinates: [coordinates] },
      };
    }),
  };
}
function update() {
  if (
    !Number.isFinite(props.latitude) ||
    !Number.isFinite(props.longitude) ||
    !Number.isFinite(props.radiusM) ||
    Math.abs(props.latitude) > 90 ||
    Math.abs(props.longitude) > 180
  )
    return;
  marker?.setLngLat([props.longitude, props.latitude]);
  if (map?.isStyleLoaded())
    (map.getSource("zones") as GeoJSONSource)?.setData(data());
}
onMounted(() => {
  if (!element.value) return;
  try {
    map = new Map({
      container: element.value,
      center: [props.longitude, props.latitude],
      zoom: props.zones.length ? 13 : 1,
      transformRequest: (url, type) =>
        type === "Tile" ? { url, referrerPolicy: "strict-origin" } : { url },
      style: {
        version: 8,
        sources: {
          osm: {
            type: "raster",
            tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
            tileSize: 256,
            attribution:
              '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
          },
          zones: { type: "geojson", data: data() },
        },
        layers: [
          { id: "osm", type: "raster", source: "osm" },
          {
            id: "zones-fill",
            type: "fill",
            source: "zones",
            paint: { "fill-color": "#2c7db9", "fill-opacity": 0.2 },
          },
          {
            id: "zones-line",
            type: "line",
            source: "zones",
            paint: { "line-color": "#2c7db9", "line-width": 2 },
          },
        ],
      },
    });
    marker = new Marker()
      .setLngLat([props.longitude, props.latitude])
      .addTo(map);
    map.on("click", (e) =>
      emit(
        "pick",
        e.lngLat.lat,
        ((((e.lngLat.lng + 180) % 360) + 360) % 360) - 180,
      ),
    );
    map.on("error", () => {
      error.value = "地图暂不可用，可在下方输入经纬度。";
    });
    map.on("load", update);
  } catch {
    error.value = "地图暂不可用，可在下方输入经纬度。";
  }
});
watch(
  () => [props.latitude, props.longitude, props.radiusM, props.zones],
  update,
  { deep: true },
);
watch(
  () => [props.latitude, props.longitude],
  () => {
    if (
      Number.isFinite(props.latitude) &&
      Math.abs(props.latitude) <= 90 &&
      Number.isFinite(props.longitude) &&
      Math.abs(props.longitude) <= 180
    )
      map?.easeTo({ center: [props.longitude, props.latitude], duration: 0 });
  },
);
onBeforeUnmount(() => {
  marker?.remove();
  map?.remove();
});
</script>
<template>
  <div>
    <div
      ref="element"
      class="privacy-map"
      aria-label="隐私位置地图，点击选择圆心"
    />
    <p v-if="error" role="status">{{ error }}</p>
  </div>
</template>
<style scoped>
.privacy-map {
  height: 280px;
  border: 1px solid var(--border-1);
  border-radius: var(--radius);
}
p {
  font-size: 12px;
  color: var(--text-2);
  margin-top: 8px;
}
</style>
