<script setup lang="ts">
import {
  BookOpen,
  Activity,
  House,
  LayoutGrid,
  ChartNoAxesCombined,
  Heart,
  Sparkles,
  Settings,
  ArrowRight,
  Moon,
  Sun,
  LogOut,
  Link,
  ShieldCheck,
  CalendarDays,
  Footprints,
  Ruler,
  RefreshCw,
  Download,
  MapPin,
  ChevronLeft,
  ChevronRight,
  Check,
  X,
  LoaderCircle,
  Unplug,
  Search,
  Filter,
  Trophy,
  Clock,
  Mountain,
  Flame,
  Gauge,
  ExternalLink,
  Copy,
  Ellipsis,
  Bike,
  Waves,
  Dumbbell,
  BicepsFlexed,
  HandFist,
} from "@lucide/vue";
import type { Component } from "vue";
withDefaults(defineProps<{ name: string; size?: number }>(), { size: 20 });
const icons: Record<string, Component> = {
  book: BookOpen,
  pulse: Activity,
  home: House,
  grid: LayoutGrid,
  activity: ChartNoAxesCombined,
  heart: Heart,
  training: Sparkles,
  settings: Settings,
  arrow: ArrowRight,
  moon: Moon,
  sun: Sun,
  logout: LogOut,
  link: Link,
  shield: ShieldCheck,
  calendar: CalendarDays,
  steps: Footprints,
  distance: Ruler,
  refresh: RefreshCw,
  download: Download,
  location: MapPin,
  previous: ChevronLeft,
  next: ChevronRight,
  check: Check,
  close: X,
  loading: LoaderCircle,
  unplug: Unplug,
  search: Search,
  filter: Filter,
  trophy: Trophy,
  clock: Clock,
  mountain: Mountain,
  flame: Flame,
  gauge: Gauge,
  external: ExternalLink,
  copy: Copy,
  more: Ellipsis,
  bike: Bike,
  swim: Waves,
  strength: Dumbbell,
  "biceps-flexed": BicepsFlexed,
  "hand-fist": HandFist,
};
</script>
<template>
  <!-- Lucide 1.85 sport icons; ISC notice retained in third-party/lucide-LICENSE. -->
  <svg
    v-if="
      [
        'person-running',
        'person-cycling',
        'person-walking',
        'person-swimming',
      ].includes(name)
    "
    xmlns="http://www.w3.org/2000/svg"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    class="lucide"
    :class="`lucide-${name}`"
    aria-hidden="true"
  >
    <template v-if="name === 'person-running'">
      <path
        d="M14 21v-3.599a2 2 0 00-.857-1.64l-1.886-1.314a2 2 0 01-.74-2.317L12 8"
      />
      <path
        d="M19 11h-2.173a1 1 0 01-.835-.45L14.904 8.9a2 2 0 00-1.67-.9H9.597a2 2 0 00-1.485.66L6 11"
      />
      <path d="M4 19h2.354a2 2 0 001.725-.988l.58-.988" />
      <circle cx="13" cy="4" r="1" fill="currentColor" />
    </template>
    <template v-else-if="name === 'person-cycling'">
      <path
        d="M12 17.5v-2.672a2 2 0 00-.586-1.414l-2.006-2.006a.5.5 0 01.053-.754l3.116-2.337a.5.5 0 01.716.123l1.113 1.67a2 2 0 001.664.89H17"
      />
      <circle cx="16" cy="5" r="1" fill="currentColor" />
      <circle cx="18.5" cy="17.5" r="3.5" />
      <circle cx="5.5" cy="17.5" r="3.5" />
    </template>
    <template v-else-if="name === 'person-swimming'">
      <path d="m11 10-4 5" />
      <path d="M2 15q2.5 2 5 0t5 0 5 0 5 0" />
      <path d="M2 20q2.5 2 5 0t5 0 5 0 5 0" />
      <path
        d="M6 4s.17 4.706 5 6c.978.262 2.092.617 2.745 1C16.315 12.507 17 15 17 15"
      />
      <circle cx="14.914" cy="6.414" r="1" fill="currentColor" />
    </template>
    <template v-else>
      <path
        d="m17 21-1.774-4.119a2 2 0 00-.694-.85l-2.275-1.584a2 2 0 01-.74-2.317L13 8"
      />
      <path d="m6 21 2.429-1.62a2 2 0 00.788-1.031l.442-1.325" />
      <path
        d="m7 12 1.16-2.32a2 2 0 011.046-.962l1.436-.575A2 2 0 0111.385 8h2.174a2 2 0 011.897 1.367l.282.847a2 2 0 001.003 1.156L18 12"
      />
      <circle cx="14" cy="4" r="1" fill="currentColor" />
    </template>
  </svg>
  <component
    v-else
    :is="icons[name] || Activity"
    :size="size"
    :stroke-width="1.7"
    aria-hidden="true"
  />
</template>
