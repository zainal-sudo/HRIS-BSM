<script setup lang="ts">
import { ref } from "vue";
import { formatNumber } from "@/utils/format";

/**
 * Input angka dengan pemisah ribuan ala Indonesia (2.588.646).
 * - Saat tidak fokus: tampil dengan separator ribuan.
 * - Saat fokus: tampil angka mentah + terseleksi semua, tinggal ketik.
 * - v-model selalu number (kosong = 0), siap disimpan ke backend.
 */
const props = withDefaults(
  defineProps<{ modelValue?: number | null; liveFormat?: boolean }>(),
  {
    modelValue: 0,
    liveFormat: false,
  }
);
const emit = defineEmits<{ (e: "update:modelValue", v: number): void }>();

const focused = ref(false);
const draft = ref("");

const num = (v: unknown): number => {
  const n = Number(v);
  return isNaN(n) ? 0 : n;
};

function onFocus(e: FocusEvent) {
  focused.value = true;
  const n = Math.trunc(num(props.modelValue));
  draft.value = n === 0 ? "" : props.liveFormat ? formatNumber(n) : String(n);
  const el = e.target as HTMLInputElement;
  requestAnimationFrame(() => el.select());
}

function posSetelahDigit(teks: string, jumlahDigit: number): number {
  if (jumlahDigit <= 0) return 0;
  let count = 0;
  for (let i = 0; i < teks.length; i++) {
    if (/\d/.test(teks[i])) {
      count += 1;
      if (count >= jumlahDigit) return i + 1;
    }
  }
  return teks.length;
}

function onInput(e: Event) {
  const el = e.target as HTMLInputElement;
  const caret = el.selectionStart ?? el.value.length;
  const digitsBefore = el.value.slice(0, caret).replace(/[^\d]/g, "").length;
  // Hanya digit; buang nol di depan agar "0" + ketikan tidak menempel
  const digits = el.value.replace(/[^\d]/g, "").replace(/^0+(?=\d)/, "");
  const numeric = digits === "" ? 0 : Number(digits);
  const nextVal = props.liveFormat && digits !== "" ? formatNumber(numeric) : digits;
  draft.value = nextVal;
  // Tulis balik agar posisi kursor tetap
  if (el.value !== nextVal) {
    el.value = nextVal;
    if (props.liveFormat) {
      const nextPos = posSetelahDigit(nextVal, digitsBefore);
      el.setSelectionRange(nextPos, nextPos);
    }
  }
  emit("update:modelValue", numeric);
}

function onBlur() {
  focused.value = false;
}
</script>

<template>
  <input
    :value="focused ? draft : formatNumber(num(modelValue))"
    type="text"
    inputmode="numeric"
    autocomplete="off"
    spellcheck="false"
    @focus="onFocus"
    @input="onInput"
    @blur="onBlur"
  />
</template>
