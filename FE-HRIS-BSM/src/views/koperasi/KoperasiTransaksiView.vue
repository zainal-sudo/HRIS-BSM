<script setup lang="ts">
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch } from "vue";
import { useToast } from "vue-toastification";
import MsIcon from "@/components/MsIcon.vue";
import CurrencyInput from "@/components/CurrencyInput.vue";
import { api, getErrorMessage } from "@/api/axios";
import { formatNumber, todaySql } from "@/utils/format";

/**
 * Koperasi - Transaksi
 * Buku besar simpanan, pinjaman & angsuran. Potongan dari Proses Gaji
 * (sumber "Potong Gaji") tampil di sini secara otomatis dan tidak bisa
 * dihapus manual.
 */

interface AnggotaLookup {
  nik: string;
  nama: string;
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
}

const JENIS_OPTIONS = [
  { value: "PINJAMAN", label: "Pinjaman" },
  { value: "ANGSURAN", label: "Angsuran" },
  { value: "SIMPANAN_POKOK", label: "Simpanan Pokok" },
];

const SUMBER_OPTIONS = [
  { value: "", label: "Semua Sumber" },
  { value: "MANUAL", label: "Manual" },
  { value: "GAJI", label: "Potong Gaji" },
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
    const { data } = await api.get("/koperasi/transaksi", {
      params: {
        q: kataKunci.value.trim(),
        jenis: jenisFilter.value,
        sumber: sumberFilter.value,
        page: page.value,
        limit,
      },
    });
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
  keterangan: "",
});

const anggotaOptions = computed(() =>
  anggotaList.value.map((a) => ({
    ...a,
    label: `${a.nik} - ${a.nama}`,
  }))
);

const anggotaTerpilih = computed(() =>
  anggotaList.value.find((a) => a.nik === form.nik) || null
);

function bukaTambah() {
  form.nik = null;
  form.tanggal = todaySql();
  form.jenis = "PINJAMAN";
  form.jumlah = 0;
  form.keterangan = "";
  addOpen.value = true;
}

async function simpanTransaksi() {
  if (!form.nik) {
    toast.warning("Pilih anggota terlebih dahulu");
    return;
  }
  if (num(form.jumlah) <= 0) {
    toast.warning("Jumlah harus lebih dari 0");
    return;
  }
  saving.value = true;
  try {
    await api.post("/koperasi/transaksi", {
      nik: form.nik,
      tanggal: form.tanggal,
      jenis: form.jenis,
      jumlah: num(form.jumlah),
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
      </div>
      <div class="toolbar-right">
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
              <th style="width: 100px">Tanggal</th>
              <th style="width: 115px">NIK</th>
              <th style="width: 180px">Nama</th>
              <th style="width: 150px">Jenis</th>
              <th class="r" style="width: 130px">Jumlah</th>
              <th style="width: 105px">Sumber</th>
              <th class="c" style="width: 80px">Periode</th>
              <th>Keterangan</th>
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
              <td class="r">{{ fmt(t.jumlah) }}</td>
              <td>
                <span class="src-badge" :class="t.sumber === 'GAJI' ? 'gaji' : 'manual'">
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
            Sisa hutang: <b>{{ fmt(anggotaTerpilih.hutang) }}</b> ·
            Cicilan/bulan: <b>{{ fmt(anggotaTerpilih.cicilan) }}</b>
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
              <label class="lbl">Jumlah</label>
              <CurrencyInput v-model="form.jumlah" class="dialog-money" />
            </div>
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
.table-scroll { overflow: auto; max-height: 62vh; }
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
  margin: -2px 0 8px;
  padding: 6px 8px;
  border: 1px solid #cfe0f5;
  background: #eef5fd;
  color: #2d4d77;
  font-size: 11px;
}
</style>
