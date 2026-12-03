<script setup lang="ts">
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch } from "vue";
import { useToast } from "vue-toastification";
import MsIcon from "@/components/MsIcon.vue";
import CurrencyInput from "@/components/CurrencyInput.vue";
import ColumnFilterPopup from "@/components/ColumnFilterPopup.vue";
import { api, getErrorMessage } from "@/api/axios";
import { formatNumber, todaySql } from "@/utils/format";
import { nextSort, sortIconName, type SortDir } from "@/utils/table";

/**
 * Koperasi - Transaksi
 * Buku besar simpanan, pinjaman & angsuran. Potongan dari Proses Gaji
 * (sumber "Potong Gaji") tampil di sini secara otomatis dan tidak bisa
 * dihapus manual.
 */

interface AnggotaLookup {
  nik: string;
  nama: string;
  simpanan?: number;
  hutang: number;
  cicilan: number;
}

interface Transaksi {
  id: number;
  nik: string;
  nama: string;
  tanggal: string;
  periode: number | null;
  tahun: number | null;
  jenis: string;
  jenis_label: string;
  jumlah: number;
  sumber: string;
  sumber_label: string;
  keterangan: string;
}

interface Ringkasan {
  simpanan?: number;
  penarikan?: number;
  pinjaman?: number;
  angsuran?: number;
  total_jumlah?: number;
}

const JENIS_OPTIONS = [
  { value: "PINJAMAN", label: "Pinjaman" },
  { value: "ANGSURAN", label: "Angsuran" },
  { value: "SIMPANAN_POKOK", label: "Simpanan Pokok" },
  { value: "EXIT_CLEARANCE", label: "Exit Clearance" },
];

const SUMBER_OPTIONS = [
  { value: "", label: "Semua Sumber" },
  { value: "MANUAL", label: "Manual" },
  { value: "GAJI", label: "Potong Gaji" },
  { value: "PROSES", label: "Proses Bulanan" },
];

const toast = useToast();

const rows = ref<Transaksi[]>([]);
const ringkasan = ref<Ringkasan>({});
const total = ref(0);
const page = ref(1);
const limit = 25;
const totalPages = ref(1);
const loading = ref(false);

const kataKunci = ref("");
const jenisFilter = ref("");
const sumberFilter = ref("");
const anggotaList = ref<AnggotaLookup[]>([]);

const columns = [
  { key: "tanggal", label: "Tanggal", width: "100px", align: "" },
  { key: "nik", label: "NIK", width: "115px", align: "" },
  { key: "nama", label: "Nama", width: "180px", align: "" },
  { key: "jenis", label: "Jenis", width: "150px", align: "" },
  { key: "jumlah", label: "Jumlah", width: "130px", align: "r" },
  { key: "sumber", label: "Sumber", width: "105px", align: "" },
  { key: "periode", label: "Periode", width: "80px", align: "c" },
  { key: "keterangan", label: "Keterangan", width: "", align: "" },
] as const;

const sortBy = ref<string | null>(null);
const sortDir = ref<SortDir | null>(null);
const filterSets = reactive<Record<string, string[]>>({});
const openFilterKey = ref<string | null>(null);

const hasColFilters = computed(() =>
  Object.values(filterSets).some((arr) => Array.isArray(arr) && arr.length > 0)
);

function isFilterActive(key: string): boolean {
  return !!filterSets[key] && filterSets[key].length > 0;
}

function toggleFilterPopup(key: string) {
  openFilterKey.value = openFilterKey.value === key ? null : key;
}

function toggleSort(key: string) {
  const s = nextSort(sortBy.value, sortDir.value, key);
  sortBy.value = s.key;
  sortDir.value = s.dir;
  page.value = 1;
  void muatData();
}

function sortIcon(key: string): string {
  return sortIconName(key, sortBy.value, sortDir.value);
}

async function fetchDistinct(key: string): Promise<(string | number)[]> {
  const params: Record<string, any> = {
    distinct: key,
    q: kataKunci.value.trim(),
    jenis: jenisFilter.value,
    sumber: sumberFilter.value,
  };
  for (const [k, arr] of Object.entries(filterSets)) {
    if (k !== key && Array.isArray(arr) && arr.length > 0) {
      params[`filterSet_${k}`] = arr;
    }
  }
  const { data } = await api.get("/koperasi/transaksi", { params });
  return (data.data || []) as (string | number)[];
}

function applyFilterSet(key: string, values: string[]) {
  if (values.length === 0) {
    delete filterSets[key];
  } else {
    filterSets[key] = values;
  }
  openFilterKey.value = null;
  page.value = 1;
  void muatData();
}

function clearColFilters() {
  for (const k of Object.keys(filterSets)) delete filterSets[k];
  page.value = 1;
  void muatData();
}

let timer: ReturnType<typeof setTimeout> | null = null;

const num = (v: unknown): number => {
  const n = Number(v);
  return isNaN(n) ? 0 : n;
};
const fmt = (v: number) => formatNumber(Math.round(num(v)));

async function muatAnggota() {
  try {
    const { data } = await api.get("/koperasi/anggota/lookup");
    anggotaList.value = data.data || [];
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal memuat daftar anggota"));
  }
}

async function muatData() {
  loading.value = true;
  try {
    const params: Record<string, any> = {
      q: kataKunci.value.trim(),
      jenis: jenisFilter.value,
      sumber: sumberFilter.value,
      page: page.value,
      limit,
    };
    if (sortBy.value && sortDir.value) {
      params.sort_by = sortBy.value;
      params.sort_dir = sortDir.value;
    }
    for (const [k, arr] of Object.entries(filterSets)) {
      if (Array.isArray(arr) && arr.length > 0) params[`filterSet_${k}`] = arr;
    }
    const { data } = await api.get("/koperasi/transaksi", { params });
    const d = data.data || {};
    rows.value = d.rows || [];
    total.value = num(d.total);
    totalPages.value = num(d.totalPages) || 1;
    ringkasan.value = d.ringkasan || {};
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal memuat transaksi koperasi"));
  } finally {
    loading.value = false;
  }
}

function cariSekarang() {
  page.value = 1;
  void muatData();
}

watch(kataKunci, () => {
  if (timer) clearTimeout(timer);
  timer = setTimeout(cariSekarang, 350);
});
watch([jenisFilter, sumberFilter], cariSekarang);
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer);
});

function pindahHalaman(p: number) {
  if (p < 1 || p > totalPages.value || p === page.value) return;
  page.value = p;
  void muatData();
}

/* ---------------- Tambah transaksi ---------------- */
const addOpen = ref(false);
const saving = ref(false);
const form = reactive({
  nik: null as string | null,
  tanggal: todaySql(),
  jenis: "PINJAMAN",
  jumlah: 0,
  tenor: null as number | null,
  cicilan: 0,
  keterangan: "",
});

const anggotaOptions = computed(() =>
  anggotaList.value.map((a) => ({
    ...a,
    label: `${a.nik} - ${a.nama}`,
  }))
);

const anggotaTerpilih = ref<AnggotaLookup | null>(null);

watch(
  () => form.nik,
  async (nik) => {
    if (!nik) {
      anggotaTerpilih.value = null;
      return;
    }
    const dariDaftar = anggotaList.value.find((a) => a.nik === nik) || null;
    anggotaTerpilih.value = dariDaftar;
    try {
      const { data } = await api.get(`/koperasi/anggota/${encodeURIComponent(nik)}`);
      if (form.nik === nik && data?.data) {
        anggotaTerpilih.value = {
          nik: data.data.nik,
          nama: data.data.nama_karyawan || data.data.nama,
          simpanan: num(data.data.simpanan),
          hutang: num(data.data.hutang),
          cicilan: num(data.data.cicilan),
        };
      }
    } catch {
      /* gunakan nilai dari lookup bila gagal ambil detail */
    }
  }
);

const isExitClearance = computed(() => form.jenis === "EXIT_CLEARANCE");
const isPinjaman = computed(() => form.jenis === "PINJAMAN");

watch(
  [() => form.jenis, () => form.jumlah, () => form.tenor],
  ([jenis, jumlah, tenor]) => {
    if (jenis !== "PINJAMAN") {
      form.tenor = null;
      form.cicilan = 0;
      return;
    }
    const t = num(tenor);
    const j = num(jumlah);
    form.cicilan = t > 0 && j > 0 ? Math.round(j / t) : 0;
  }
);

const exitClearanceJumlah = computed(() => {
  if (!anggotaTerpilih.value) return 0;
  return num(anggotaTerpilih.value.simpanan) - num(anggotaTerpilih.value.hutang);
});

const estimasiSaldo = computed(() => {
  if (!anggotaTerpilih.value) return null;
  const hutang = num(anggotaTerpilih.value.hutang);
  const simpanan = num(anggotaTerpilih.value.simpanan);
  if (isExitClearance.value) {
    const net = exitClearanceJumlah.value;
    const ket =
      net > 0
        ? "Pengembalian ke karyawan"
        : net < 0
          ? "Kekurangan bayar karyawan"
          : "Impas (lunas)";
    return {
      label: `Exit Clearance (${ket}) — simpanan & hutang menjadi 0, status nonaktif`,
      nilai: net,
      danger: net < 0,
    };
  }
  const jml = num(form.jumlah);
  if (jml <= 0) return null;
  if (form.jenis === "PINJAMAN") {
    return { label: "Saldo hutang setelah transaksi", nilai: hutang + jml, danger: true };
  }
  if (form.jenis === "ANGSURAN") {
    return { label: "Sisa hutang setelah transaksi", nilai: Math.max(0, hutang - jml), danger: hutang - jml > 0 };
  }
  if (form.jenis === "SIMPANAN_POKOK") {
    return { label: "Saldo simpanan setelah transaksi", nilai: simpanan + jml, danger: false };
  }
  return null;
});

function bukaTambah() {
  form.nik = null;
  form.tanggal = todaySql();
  form.jenis = "PINJAMAN";
  form.jumlah = 0;
  form.tenor = null;
  form.cicilan = 0;
  form.keterangan = "";
  anggotaTerpilih.value = null;
  addOpen.value = true;
  void muatAnggota();
}

async function simpanTransaksi() {
  if (!form.nik) {
    toast.warning("Pilih anggota terlebih dahulu");
    return;
  }
  const jumlahKirim = isExitClearance.value ? exitClearanceJumlah.value : num(form.jumlah);
  if (!isExitClearance.value && jumlahKirim <= 0) {
    toast.warning("Jumlah harus lebih dari 0");
    return;
  }
  saving.value = true;
  try {
    await api.post("/koperasi/transaksi", {
      nik: form.nik,
      tanggal: form.tanggal,
      jenis: form.jenis,
      jumlah: jumlahKirim,
      tenor: isPinjaman.value ? num(form.tenor) : undefined,
      cicilan: isPinjaman.value ? num(form.cicilan) : undefined,
      keterangan: form.keterangan,
    });
    toast.success("Transaksi koperasi berhasil disimpan");
    addOpen.value = false;
    page.value = 1;
    await Promise.all([muatData(), muatAnggota()]);
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal menyimpan transaksi"));
  } finally {
    saving.value = false;
  }
}

async function hapusTransaksi(t: Transaksi) {
  if (t.sumber === "GAJI") {
    toast.warning("Transaksi potong gaji tidak bisa dihapus. Simpan ulang Proses Gaji periodenya.");
    return;
  }
  if (!window.confirm(`Hapus transaksi ${t.jenis_label} ${fmt(t.jumlah)} untuk ${t.nama}?`)) {
    return;
  }
  try {
    await api.delete(`/koperasi/transaksi/${t.id}`);
    toast.success("Transaksi dihapus");
    await Promise.all([muatData(), muatAnggota()]);
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal menghapus transaksi"));
  }
}

/* ---------------- Proses Koperasi Bulanan (Unit Non-Gaji) ---------------- */
interface ProsesRow {
  nik: string;
  nama: string;
  kd_unit: string;
  unit: string;
  jabatan: string;
  saldo_simpanan: number;
  hutang: number;
  cicilan: number;
  simpankoperasi: number;
  angsuran: number;
}

const BULAN = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];
const now = new Date();
const bulanOptions = BULAN.map((label, i) => ({ label, value: i + 1 }));
const tahunOptions = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1];

const prosesOpen = ref(false);
const prosesLoading = ref(false);
const prosesSaving = ref(false);
const prosesSudah = ref(0);
const prosesRows = ref<ProsesRow[]>([]);
const prosesFilter = reactive({
  periode: now.getMonth() + 1,
  tahun: now.getFullYear(),
  unit: "",
  simpananDefault: 100000,
});

const prosesTotal = computed(() => ({
  simpanan: prosesRows.value.reduce((s, r) => s + num(r.simpankoperasi), 0),
  hutang: prosesRows.value.reduce((s, r) => s + num(r.hutang), 0),
  angsuran: prosesRows.value.reduce((s, r) => s + Math.min(num(r.angsuran), Math.max(0, num(r.hutang))), 0),
}));

async function muatPreviewProses() {
  prosesLoading.value = true;
  try {
    const { data } = await api.get("/koperasi/proses-bulanan", {
      params: {
        periode: prosesFilter.periode,
        tahun: prosesFilter.tahun,
        unit: prosesFilter.unit,
        simpanan: num(prosesFilter.simpananDefault),
      },
    });
    const d = data.data || {};
    prosesRows.value = (d.rows || []).map((r: any) => ({
      ...r,
      saldo_simpanan: num(r.saldo_simpanan),
      hutang: num(r.hutang),
      cicilan: num(r.cicilan),
      simpankoperasi: num(r.simpankoperasi),
      angsuran: num(r.angsuran),
    }));
    prosesSudah.value = num(d.sudahProses);
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal memuat preview proses koperasi bulanan"));
  } finally {
    prosesLoading.value = false;
  }
}

function bukaProsesBulanan() {
  prosesOpen.value = true;
  void muatPreviewProses();
}

function terapkanSimpananSemua() {
  const nominal = Math.max(0, num(prosesFilter.simpananDefault));
  for (const r of prosesRows.value) {
    r.simpankoperasi = nominal;
  }
  toast.info(`Simpanan pokok semua baris disetel ke ${fmt(nominal)}`);
}

async function simpanProsesBulanan() {
  if (prosesRows.value.length === 0) {
    toast.warning("Tidak ada anggota untuk diproses");
    return;
  }
  if (
    prosesSudah.value > 0 &&
    !window.confirm(
      `Periode ${prosesFilter.periode}/${prosesFilter.tahun} sudah memiliki ${prosesSudah.value} transaksi proses. Memproses ulang akan mengganti transaksi proses periode tersebut. Lanjutkan?`
    )
  ) {
    return;
  }
  prosesSaving.value = true;
  try {
    const { data } = await api.post("/koperasi/proses-bulanan", {
      periode: prosesFilter.periode,
      tahun: prosesFilter.tahun,
      unit: prosesFilter.unit,
      rows: prosesRows.value.map((r) => ({
        nik: r.nik,
        simpankoperasi: Math.max(0, num(r.simpankoperasi)),
        angsuran: Math.min(Math.max(0, num(r.angsuran)), Math.max(0, num(r.hutang))),
      })),
    });
    toast.success(data.message || "Proses koperasi bulanan berhasil disimpan");
    prosesOpen.value = false;
    page.value = 1;
    await Promise.all([muatData(), muatAnggota()]);
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal menyimpan proses koperasi bulanan"));
  } finally {
    prosesSaving.value = false;
  }
}

onMounted(() => {
  void muatAnggota();
  void muatData();
});
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h2 class="page-title">Koperasi - Transaksi</h2>
        <div class="page-sub">Buku besar simpanan, pinjaman &amp; angsuran anggota</div>
      </div>
    </div>

    <div class="summary-strip">
      <div class="sum-item">
        <span class="sum-icon masuk"><MsIcon name="savings" :size="15" /></span>
        <b>{{ fmt(ringkasan.simpanan || 0) }}</b> Simpanan Masuk
      </div>
      <div class="sum-item">
        <span class="sum-icon potong"><MsIcon name="undo" :size="15" /></span>
        <b>{{ fmt(ringkasan.penarikan || 0) }}</b> Penarikan
      </div>
      <div class="sum-item">
        <span class="sum-icon lembur"><MsIcon name="account_balance" :size="15" /></span>
        <b>{{ fmt(ringkasan.pinjaman || 0) }}</b> Pinjaman
      </div>
      <div class="sum-item">
        <span class="sum-icon total"><MsIcon name="payments" :size="15" /></span>
        <b>{{ fmt(ringkasan.angsuran || 0) }}</b> Angsuran
      </div>
    </div>

    <div class="toolbar">
      <div class="toolbar-left">
        <div class="search-box">
          <MsIcon name="search" :size="14" />
          <input v-model="kataKunci" type="text" placeholder="Cari NIK / nama / keterangan..." />
          <button v-if="kataKunci" class="search-clear" title="Hapus pencarian" @click="kataKunci = ''">
            <MsIcon name="close" :size="13" />
          </button>
        </div>
        <select v-model="jenisFilter" class="filter-select">
          <option value="">Semua Jenis</option>
          <option v-for="j in JENIS_OPTIONS" :key="j.value" :value="j.value">{{ j.label }}</option>
        </select>
        <select v-model="sumberFilter" class="filter-select">
          <option v-for="s in SUMBER_OPTIONS" :key="s.value" :value="s.value">{{ s.label }}</option>
        </select>
        <button class="btn" :disabled="loading" @click="muatData">
          <MsIcon name="refresh" :size="15" /> {{ loading ? "Memuat..." : "Refresh" }}
        </button>
        <button v-if="hasColFilters" class="btn" title="Hapus semua filter kolom" @click="clearColFilters">
          <MsIcon name="filter_alt_off" :size="14" /> Reset Filter
        </button>
      </div>
      <div class="toolbar-right">
        <button class="btn" title="Proses bulanan UD Bina Sarana Medika & PT Kalirejo Makmur" @click="bukaProsesBulanan">
          <MsIcon name="event_repeat" :size="15" /> Proses Bulanan
        </button>
        <button class="btn primary" @click="bukaTambah">
          <MsIcon name="add_card" :size="15" /> Tambah Transaksi
        </button>
      </div>
    </div>

    <div class="table-card">
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th
                v-for="(c, idx) in columns"
                :key="c.key"
                class="sortable"
                :class="[c.align, { sorted: sortBy === c.key, 'filter-open': openFilterKey === c.key }]"
                :style="c.width ? { width: c.width } : undefined"
                title="Klik untuk mengurutkan"
                @click="toggleSort(c.key)"
              >
                {{ c.label }}<MsIcon :name="sortIcon(c.key)" :size="12" className="th-sort" />
                <button
                  class="th-filter"
                  :class="{ active: isFilterActive(c.key) || openFilterKey === c.key }"
                  title="Filter kolom ini"
                  @click.stop="toggleFilterPopup(c.key)"
                >
                  <MsIcon :name="isFilterActive(c.key) ? 'filter_alt' : 'filter_list'" :size="12" />
                  <span v-if="isFilterActive(c.key)" class="filter-dot"></span>
                </button>
                <ColumnFilterPopup
                  v-if="openFilterKey === c.key"
                  :class="{ 'align-right': idx > columns.length / 2 }"
                  :col-label="c.label"
                  :selected="filterSets[c.key] || []"
                  :fetch-values="() => fetchDistinct(c.key)"
                  @apply="(vals) => applyFilterSet(c.key, vals)"
                  @close="openFilterKey = null"
                  @click.stop
                />
              </th>
              <th class="c" style="width: 55px">Aksi</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="loading">
              <td colspan="9" class="row-empty">Memuat data...</td>
            </tr>
            <tr v-else-if="rows.length === 0">
              <td colspan="9" class="row-empty">Belum ada transaksi koperasi.</td>
            </tr>
            <tr v-for="t in rows" :key="t.id">
              <td>{{ t.tanggal }}</td>
              <td>{{ t.nik }}</td>
              <td :title="t.nama">{{ t.nama }}</td>
              <td>{{ t.jenis_label }}</td>
              <td class="r" :class="{ 'txt-danger': num(t.jumlah) < 0 }">{{ fmt(t.jumlah) }}</td>
              <td>
                <span
                  class="src-badge"
                  :class="t.sumber === 'GAJI' ? 'gaji' : t.sumber === 'PROSES' ? 'proses' : 'manual'"
                >
                  {{ t.sumber_label }}
                </span>
              </td>
              <td class="c">{{ t.periode && t.tahun ? `${t.periode}/${t.tahun}` : "-" }}</td>
              <td :title="t.keterangan">{{ t.keterangan || "-" }}</td>
              <td class="c">
                <button
                  class="mini-btn"
                  :disabled="t.sumber === 'GAJI'"
                  :title="t.sumber === 'GAJI' ? 'Tidak bisa dihapus (potong gaji)' : 'Hapus transaksi'"
                  @click="hapusTransaksi(t)"
                >
                  <MsIcon name="delete" :size="14" />
                </button>
              </td>
            </tr>
          </tbody>
          <tfoot v-if="rows.length > 0">
            <tr>
              <td colspan="4" class="r strong">TOTAL SEMUA</td>
              <td class="r strong" :class="{ 'txt-danger': num(ringkasan.total_jumlah) < 0 }">
                {{ fmt(ringkasan.total_jumlah || 0) }}
              </td>
              <td colspan="4"></td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div class="table-foot">
        <span class="table-note-inline">
          <MsIcon name="info" :size="13" />
          {{ total }} transaksi. Sumber <b>Potong Gaji</b> dibuat otomatis saat Proses Gaji disimpan.
        </span>
        <div class="pager">
          <button class="btn-page" :disabled="page <= 1" @click="pindahHalaman(page - 1)">
            <MsIcon name="chevron_left" :size="15" />
          </button>
          <span>Hal {{ page }} / {{ totalPages }}</span>
          <button class="btn-page" :disabled="page >= totalPages" @click="pindahHalaman(page + 1)">
            <MsIcon name="chevron_right" :size="15" />
          </button>
        </div>
      </div>
    </div>

    <!-- Dialog tambah transaksi -->
    <v-dialog v-model="addOpen" max-width="520" persistent>
      <v-card rounded="false">
        <v-card-title class="text-body-1 font-weight-bold">Tambah Transaksi Koperasi</v-card-title>
        <v-card-text>
          <label class="lbl">Anggota</label>
          <v-autocomplete
            v-model="form.nik"
            :items="anggotaOptions"
            item-title="label"
            item-value="nik"
            placeholder="Ketik NIK atau nama anggota..."
            no-data-text="Anggota tidak ditemukan"
            clearable
            density="compact"
            variant="outlined"
            hide-details
            class="mb-2"
          />
          <div v-if="anggotaTerpilih" class="anggota-info">
            <div class="anggota-info-grid">
              <div>
                <span class="ai-lbl">Saldo Hutang Saat Ini</span>
                <b :class="{ 'ai-danger': num(anggotaTerpilih.hutang) > 0 }">
                  {{ fmt(anggotaTerpilih.hutang) }}
                </b>
              </div>
              <div>
                <span class="ai-lbl">Cicilan / Bulan</span>
                <b>{{ fmt(anggotaTerpilih.cicilan) }}</b>
              </div>
              <div>
                <span class="ai-lbl">Saldo Simpanan</span>
                <b>{{ fmt(anggotaTerpilih.simpanan || 0) }}</b>
              </div>
            </div>
            <div v-if="estimasiSaldo" class="ai-est">
              {{ estimasiSaldo.label }}:
              <b :class="{ 'ai-danger': estimasiSaldo.danger }">{{ fmt(estimasiSaldo.nilai) }}</b>
            </div>
          </div>

          <div class="field-grid">
            <div>
              <label class="lbl">Tanggal</label>
              <input v-model="form.tanggal" type="date" class="dialog-select" />
            </div>
            <div>
              <label class="lbl">Jenis</label>
              <select v-model="form.jenis" class="dialog-select">
                <option v-for="j in JENIS_OPTIONS" :key="j.value" :value="j.value">{{ j.label }}</option>
              </select>
            </div>
            <div>
              <label class="lbl">{{ isExitClearance ? "Jumlah (Simpanan - Hutang)" : "Jumlah" }}</label>
              <input
                v-if="isExitClearance"
                :value="anggotaTerpilih ? fmt(exitClearanceJumlah) : '0'"
                type="text"
                readonly
                class="dialog-money readonly-money"
                :class="{ 'txt-danger': exitClearanceJumlah < 0 }"
              />
              <CurrencyInput v-else v-model="form.jumlah" live-format class="dialog-money" />
            </div>
            <template v-if="isPinjaman">
              <div>
                <label class="lbl">Dicicil Berapa Kali (Bln)</label>
                <input
                  v-model.number="form.tenor"
                  type="number"
                  min="0"
                  step="1"
                  placeholder="Contoh: 12"
                  class="dialog-money"
                />
              </div>
              <div class="field-full">
                <label class="lbl">Angsuran / Bulan (Otomatis = Jumlah / Cicilan)</label>
                <CurrencyInput v-model="form.cicilan" live-format class="dialog-money" />
                <div class="field-hint">
                  {{
                    num(form.cicilan) > 0
                      ? "Cicilan bulanan anggota akan diperbarui ke nilai ini untuk Proses Gaji."
                      : "Kosongkan / isi 0 jika cicilan bulanan anggota tidak diubah."
                  }}
                </div>
              </div>
            </template>
          </div>
          <v-textarea
            v-model="form.keterangan"
            label="Keterangan"
            density="compact"
            variant="outlined"
            rows="2"
            auto-grow
            class="mt-2"
          />
        </v-card-text>
        <v-card-actions class="px-4 pb-4">
          <v-spacer />
          <v-btn variant="text" rounded="false" @click="addOpen = false">Batal</v-btn>
          <v-btn color="primary" rounded="false" :loading="saving" @click="simpanTransaksi">Simpan</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Dialog proses bulanan unit non-gaji (UD Bina Sarana Medika & PT Kalirejo Makmur) -->
    <v-dialog v-model="prosesOpen" max-width="960" persistent>
      <v-card rounded="false">
        <v-card-title class="text-body-1 font-weight-bold">
          Proses Koperasi Bulanan — UD Bina Sarana Medika &amp; PT Kalirejo Makmur
        </v-card-title>
        <v-card-text>
          <div class="proses-bar">
            <div>
              <label class="lbl">Bulan</label>
              <select v-model.number="prosesFilter.periode" class="dialog-select" @change="muatPreviewProses">
                <option v-for="b in bulanOptions" :key="b.value" :value="b.value">{{ b.label }}</option>
              </select>
            </div>
            <div>
              <label class="lbl">Tahun</label>
              <select v-model.number="prosesFilter.tahun" class="dialog-select" @change="muatPreviewProses">
                <option v-for="t in tahunOptions" :key="t" :value="t">{{ t }}</option>
              </select>
            </div>
            <div>
              <label class="lbl">Unit</label>
              <select v-model="prosesFilter.unit" class="dialog-select" @change="muatPreviewProses">
                <option value="">Semua (Bina Sarana Medika &amp; Kalirejo Makmur)</option>
                <option value="8">UD Bina Sarana Medika</option>
                <option value="7">PT Kalirejo Makmur</option>
              </select>
            </div>
            <div>
              <label class="lbl">Simpanan Pokok / Bln</label>
              <div class="proses-simp">
                <CurrencyInput v-model="prosesFilter.simpananDefault" live-format class="dialog-money" />
                <button type="button" class="mini-apply" title="Terapkan ke semua baris" @click="terapkanSimpananSemua">
                  Terapkan
                </button>
              </div>
            </div>
          </div>

          <div v-if="prosesSudah > 0" class="proses-warn">
            <MsIcon name="warning" :size="14" />
            Periode <b>{{ prosesFilter.periode }}/{{ prosesFilter.tahun }}</b> sudah memiliki
            <b>{{ prosesSudah }}</b> transaksi proses. Memproses ulang akan memperbarui transaksi periode tersebut tanpa menggandakan saldo.
          </div>

          <div class="proses-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th class="c" style="width: 38px">No</th>
                  <th style="width: 105px">NIK</th>
                  <th style="width: 170px">Nama</th>
                  <th style="width: 175px">Unit</th>
                  <th class="r" style="width: 120px">Simpanan Pokok</th>
                  <th class="r" style="width: 110px">Sisa Hutang</th>
                  <th class="r" style="width: 105px">Cicilan / Bln</th>
                  <th class="r" style="width: 120px">Potong Angsuran</th>
                </tr>
              </thead>
              <tbody>
                <tr v-if="prosesLoading">
                  <td colspan="8" class="row-empty">Memuat anggota unit...</td>
                </tr>
                <tr v-else-if="prosesRows.length === 0">
                  <td colspan="8" class="row-empty">
                    Tidak ada anggota koperasi aktif di unit yang dipilih.
                  </td>
                </tr>
                <tr v-for="(r, idx) in prosesRows" :key="r.nik">
                  <td class="c">{{ idx + 1 }}</td>
                  <td>{{ r.nik }}</td>
                  <td :title="r.nama">{{ r.nama }}</td>
                  <td :title="r.unit">{{ r.unit }}</td>
                  <td class="r editable-cell">
                    <CurrencyInput v-model="r.simpankoperasi" live-format class="cell-money" />
                  </td>
                  <td class="r" :class="{ 'txt-danger': num(r.hutang) > 0 }">{{ fmt(r.hutang) }}</td>
                  <td class="r">{{ fmt(r.cicilan) }}</td>
                  <td class="r editable-cell">
                    <CurrencyInput v-model="r.angsuran" live-format class="cell-money" />
                  </td>
                </tr>
              </tbody>
              <tfoot v-if="prosesRows.length > 0">
                <tr>
                  <td colspan="4" class="r strong">TOTAL ({{ prosesRows.length }} anggota)</td>
                  <td class="r strong">{{ fmt(prosesTotal.simpanan) }}</td>
                  <td class="r strong">{{ fmt(prosesTotal.hutang) }}</td>
                  <td></td>
                  <td class="r strong">{{ fmt(prosesTotal.angsuran) }}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </v-card-text>
        <v-card-actions class="px-4 pb-4">
          <v-btn variant="text" rounded="false" :disabled="prosesLoading" @click="muatPreviewProses">
            Muat Ulang
          </v-btn>
          <v-spacer />
          <v-btn variant="text" rounded="false" :disabled="prosesSaving" @click="prosesOpen = false">Batal</v-btn>
          <v-btn
            color="primary"
            rounded="false"
            :loading="prosesSaving"
            :disabled="prosesLoading || prosesRows.length === 0"
            @click="simpanProsesBulanan"
          >
            Proses &amp; Simpan
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.page-head { margin-bottom: 10px; }
.page-title { font-size: 16px; font-weight: 900; color: var(--ds-primary-dark, #243656); margin: 0; }
.page-sub { font-size: 11px; color: #6b7a90; }
.summary-strip { display: flex; gap: 8px; margin-bottom: 10px; flex-wrap: wrap; }
.sum-item {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 12px;
  border: 1px solid var(--ds-border, #b0b8c4);
  background: #fff;
  font-size: 11.5px;
  color: #55637a;
}
.sum-item b { font-size: 13px; color: var(--ds-on-surface, #1b2d4a); }
.sum-icon { display: flex; align-items: center; color: #fff; border-radius: 3px; padding: 3px; }
.sum-icon.total { background: #5b6472; }
.sum-icon.masuk { background: #2f9e44; }
.sum-icon.potong { background: #d63031; }
.sum-icon.lembur { background: #e8871e; }
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 7px 10px;
  margin-bottom: 10px;
  border: 1px solid var(--ds-border, #b0b8c4);
  background: linear-gradient(180deg, #42587f 0%, #334a6e 100%);
  color: #fff;
}
.toolbar-left, .toolbar-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.search-box {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 6px 0 8px;
  background: rgba(255, 255, 255, 0.12);
  border: 1px solid rgba(255, 255, 255, 0.3);
  color: #fff;
}
.search-box input {
  background: transparent;
  border: none;
  outline: none;
  color: #fff;
  font-size: 11.5px;
  font-family: "Plus Jakarta Sans", sans-serif;
  width: 220px;
}
.search-box input::placeholder { color: rgba(255, 255, 255, 0.6); }
.search-clear { border: none; background: transparent; color: rgba(255,255,255,0.75); cursor: pointer; display: flex; }
.filter-select {
  height: 30px;
  min-width: 135px;
  padding: 0 6px;
  border: 1px solid rgba(255, 255, 255, 0.3);
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
  font-size: 11.5px;
  font-family: "Plus Jakarta Sans", sans-serif;
  outline: none;
}
.filter-select option { color: #1b2d4a; }
.btn {
  height: 30px;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 0 10px;
  border: 1px solid rgba(255, 255, 255, 0.3);
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  font-family: "Plus Jakarta Sans", sans-serif;
  cursor: pointer;
  white-space: nowrap;
}
.btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.22); }
.btn.primary { background: #ffd479; border-color: #f0c26a; color: #33415c; }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.table-card { border: 1px solid var(--ds-border, #b0b8c4); background: #fff; }
.table-scroll { overflow: auto; min-height: 280px; max-height: 62vh; }
.data-table { width: 100%; border-collapse: collapse; font-size: 11px; }
.data-table th {
  position: sticky;
  top: 0;
  background: var(--ds-primary-dark, #243656);
  color: #fff;
  padding: 6px;
  text-align: left;
  border: 1px solid #1b2d4a;
  font-weight: 700;
  white-space: nowrap;
  z-index: 2;
}
.data-table th.r { text-align: right; }
.data-table th.c { text-align: center; }
.data-table th.sortable { cursor: pointer; user-select: none; }
.data-table th.sortable:hover { background: #2e4468; }
.data-table th.sorted { background: #31496f; }
.data-table th.filter-open { z-index: 20; }
.th-sort { vertical-align: middle; margin-left: 4px; opacity: 0.55; }
th.sorted .th-sort { opacity: 1; }
.th-filter {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  margin-left: 2px;
  border: none;
  background: transparent;
  color: rgba(255, 255, 255, 0.55);
  cursor: pointer;
  vertical-align: middle;
  position: relative;
  border-radius: 3px;
}
.th-filter:hover { background: rgba(255, 255, 255, 0.15); color: #fff; }
.th-filter.active { color: #ffd28a; }
.th-filter .filter-dot {
  position: absolute;
  top: 1px;
  right: 1px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #e8871e;
}
.data-table tfoot td { background: #eef2f9; font-weight: 700; }
.strong { font-weight: 800; }
.data-table td {
  padding: 4px 6px;
  border: 1px solid #d7dde5;
  color: var(--ds-on-surface, #1b2d4a);
  white-space: nowrap;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.data-table tbody tr:nth-child(even) { background: #f4f6fa; }
.data-table tbody tr:hover { background: #e9eef7; }
.c { text-align: center; }
.r { text-align: right; }
.row-empty { text-align: center; color: #8a94a3; padding: 24px !important; }
.src-badge { padding: 1px 7px; font-size: 10px; font-weight: 800; border: 1px solid; }
.src-badge.gaji { color: #1e7e34; border-color: #a7d7b3; background: #eaf7ee; }
.src-badge.proses { color: #1d4ed8; border-color: #93c5fd; background: #eff6ff; }
.src-badge.manual { color: #8a5a00; border-color: #e6c98a; background: #fdf6e6; }
.mini-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 22px;
  border: 1px solid #c3ccd8;
  background: #fff;
  color: #c0392b;
  cursor: pointer;
}
.mini-btn:disabled { color: #b8c0cc; cursor: not-allowed; background: #f4f6fa; }
.table-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 7px 10px;
  border-top: 1px solid var(--ds-border, #b0b8c4);
  background: #f7f9fc;
}
.table-note-inline { display: flex; align-items: center; gap: 5px; font-size: 10.5px; color: #6b7a90; }
.pager { display: flex; align-items: center; gap: 8px; font-size: 11px; color: #44526a; }
.btn-page {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 24px;
  border: 1px solid #c3ccd8;
  background: #fff;
  color: #33415c;
  cursor: pointer;
}
.btn-page:disabled { opacity: 0.45; cursor: not-allowed; }
.lbl { display: block; font-size: 10.5px; font-weight: 700; color: #55637a; margin-bottom: 3px; }
.field-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 6px; }
.dialog-money {
  width: 100%;
  height: 34px;
  padding: 0 8px;
  border: 1px solid #b0b8c4;
  background: #fff;
  font-family: "Plus Jakarta Sans", sans-serif;
  font-size: 12px;
  color: #1b2d4a;
  outline: none;
}
.dialog-money:focus { border-color: #3b5998; }
.readonly-money { background: #f4f6fa; font-weight: 700; cursor: default; }
.txt-danger { color: #c0392b; }
.field-full { grid-column: 1 / -1; }
.field-hint { margin-top: 3px; font-size: 10.5px; color: #6b7a90; }
.dialog-select {
  width: 100%;
  height: 34px;
  padding: 0 6px;
  border: 1px solid #b0b8c4;
  background: #fff;
  font-family: "Plus Jakarta Sans", sans-serif;
  font-size: 12px;
  color: #1b2d4a;
  outline: none;
}
.anggota-info {
  margin: -2px 0 10px;
  padding: 8px 10px;
  border: 1px solid #cfe0f5;
  background: #eef5fd;
  color: #2d4d77;
  font-size: 11px;
}
.anggota-info-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
.ai-lbl {
  display: block;
  font-size: 10px;
  color: #55637a;
}
.anggota-info-grid b {
  font-size: 12.5px;
  color: #1b2d4a;
}
.ai-danger {
  color: #c0392b !important;
}
.ai-est {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px dashed #bfd4ee;
  font-size: 11px;
}
.proses-bar {
  display: grid;
  grid-template-columns: 140px 100px 1fr 220px;
  gap: 8px;
  margin-bottom: 10px;
}
@media (max-width: 760px) {
  .proses-bar { grid-template-columns: 1fr 1fr; }
}
.proses-simp { display: flex; gap: 4px; }
.mini-apply {
  padding: 0 9px;
  height: 34px;
  border: 1px solid #3b5998;
  background: #3b5998;
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  font-family: "Plus Jakarta Sans", sans-serif;
  cursor: pointer;
  white-space: nowrap;
}
.mini-apply:hover { background: #2c4472; }
.proses-warn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  margin-bottom: 10px;
  border: 1px solid #f0c26a;
  background: #fffbeb;
  color: #92400e;
  font-size: 11.5px;
}
.proses-scroll {
  max-height: 50vh;
  overflow: auto;
  border: 1px solid #d7dde5;
}
.editable-cell { padding: 2px 4px !important; }
.cell-money {
  width: 100%;
  height: 25px;
  padding: 0 5px;
  border: 1px solid #c3ccd8;
  background: #fff;
  text-align: right;
  font-family: "Plus Jakarta Sans", sans-serif;
  font-size: 11px;
  color: #1b2d4a;
  outline: none;
}
.cell-money:focus { border-color: #3b5998; }
</style>
