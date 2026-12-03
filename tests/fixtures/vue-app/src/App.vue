<script setup lang="ts">
import { ref } from 'vue';

const items = ref(['one', 'two']);
</script>

<template>
  <ul>
    <li v-for="item in items">{{ item }}</li>
  </ul>
</template>
