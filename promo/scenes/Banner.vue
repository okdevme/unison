<script setup lang="ts">
import icon from '@/assets/icon.svg'
import { formatTime } from '@/lib/time'
import VideoArt from '../components/VideoArt.vue'
import { brand, movie, reaction } from '../content'

/**
 * Promo banner that adapts to any size with container queries: stacked when tall, side by side when wide, and only
 * logo, tagline and art when small.
 */
const screens = [
  {
    video: reaction,
    kind: 'reaction',
    time: reaction.duration,
    class: 'back',
  },
  {
    video: movie,
    kind: 'movie',
    time: movie.duration,
    class: 'front',
  },
] as const
</script>

<template>
  <div class="banner store-surface text-foreground">
    <div class="layout">
      <div class="copy">
        <div class="brand">
          <img :src="icon" alt="">
          {{ brand.name }}
        </div>
        <h1 class="tagline">
          {{ brand.tagline }}
        </h1>
        <p class="description text-muted-foreground">
          {{ brand.description }}
        </p>
        <!-- <ul class="features">
          <li v-for="f in brand.features" :key="f" class="bg-muted/70">
            {{ f }}
          </li>
        </ul> -->
      </div>
      <div class="art-box">
        <div class="art">
          <div v-for="s in screens" :key="s.kind" class="screen" :class="s.class">
            <VideoArt :kind="s.kind" />
            <div class="chip">
              <img :src="s.video.favicon" alt="">
              {{ formatTime(s.time) }}
            </div>
          </div>
          <div class="sync">
            <span class="dot" /> In sync
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.banner {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  container-type: size;
}

.layout {
  position: relative;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5cqh;
  padding: 7cqh 6cqw;
  text-align: center;
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: 0.4em;
  font-size: 4.5cqh;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.brand img {
  width: 1.5em;
  height: 1.5em;
}

.tagline {
  margin-top: 0.35em;
  font-size: 7cqh;
  line-height: 1.08;
  font-weight: 800;
  letter-spacing: -0.03em;
  text-wrap: balance;
}

.description {
  margin: 0.8em auto 0;
  max-width: 34em;
  font-size: 2.6cqh;
  line-height: 1.4;
  text-wrap: balance;
}

.features {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.6em;
  margin-top: 1.2em;
  font-size: 2.1cqh;
}
.features li {
  border-radius: 9999px;
  padding: 0.35em 0.9em;
}

.art-box {
  flex: 1;
  min-height: 0;
  width: 100%;
  display: flex;
  justify-content: center;
}
.art {
  position: relative;
  height: 100%;
  max-width: 100%;
  aspect-ratio: 16 / 9.5;
  container-type: size;
}

.screen {
  position: absolute;
  width: 64%;
  aspect-ratio: 16 / 9;
  border-radius: 2.4cqw;
  overflow: hidden;
  box-shadow:
    0 0 0 0.3cqw rgb(255 255 255 / 0.12),
    0 3cqw 6cqw rgb(0 0 0 / 0.5);
}
.screen.back {
  left: 0;
  top: 0;
}
.screen.front {
  right: 0;
  bottom: 0;
}

.chip {
  position: absolute;
  left: 3cqw;
  bottom: 3cqw;
  display: flex;
  align-items: center;
  gap: 1.2cqw;
  padding: 0.9cqw 2cqw;
  border-radius: 9999px;
  background: rgb(0 0 0 / 0.65);
  color: #fff;
  font-size: 3.6cqw;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.chip img {
  width: 4cqw;
  height: 4cqw;
}

.sync {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  align-items: center;
  gap: 1.4cqw;
  padding: 1.4cqw 3cqw;
  border-radius: 9999px;
  background: var(--primary);
  color: #fff;
  font-size: 4cqw;
  font-weight: 700;
  box-shadow: 0 1.5cqw 4cqw rgb(0 0 0 / 0.45);
  white-space: nowrap;
}
.dot {
  width: 1.8cqw;
  height: 1.8cqw;
  border-radius: 9999px;
  background: #4ade80;
  box-shadow: 0 0 0 0.6cqw rgb(74 222 128 / 0.3);
}

/* Wide: copy on the left, art on the right. */
@container (min-aspect-ratio: 2 / 1) {
  .layout {
    flex-direction: row;
    gap: 5cqw;
    padding: 9cqh 6cqw;
    text-align: left;
  }
  .copy {
    flex: 0 0 44%;
  }
  .brand {
    font-size: 6.5cqh;
  }
  .tagline {
    font-size: 11.5cqh;
  }
  .description {
    margin-left: 0;
    font-size: 4cqh;
  }
  .features {
    justify-content: flex-start;
    font-size: 3.2cqh;
  }
  .art-box {
    height: 100%;
    align-items: center;
  }
  .art {
    height: auto;
    width: 100%;
  }
}

/* Small tile: too little room for body text. */
@container (max-width: 600px) {
  .layout {
    gap: 5cqh;
    padding: 7cqh 5cqw 8cqh;
  }
  .brand {
    font-size: 7cqh;
  }
  .tagline {
    font-size: 9cqh;
    margin-top: 0.2em;
  }
  .description,
  .features {
    display: none;
  }
}
</style>
