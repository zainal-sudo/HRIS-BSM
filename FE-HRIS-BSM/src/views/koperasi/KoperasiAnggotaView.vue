<script setup lang="ts">
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch } from "vue";
import { useToast } from "vue-toastification";
import MsIcon from "@/components/MsIcon.vue";
import CurrencyInput from "@/components/CurrencyInput.vue";
import { api, getErrorMessage } from "@/api/axios";
import { formatNumber } from "@/utils/format";

/**
 * Koperasi - Anggota
 * Master anggota + saldo simpanan/hutang/cicilan + import Excel
 * (format: Nama | Saldo simpanan pokok | Saldo Hutang | Default Cicilan | NIK).
 */

interface Anggota {
  nik: string;
  nama: string;
  nama_karyawan: string;
  unit: string;
  jabatan: string;
  simpanan: number;
  hutang: number;
  cicilan: number;
  status: number;
  keterangan: string;
  diperbarui?: string;
}

interface Ringkasan {
  total: number;
  aktif: number;
  berhutang: number;
  simpanan: number;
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

const toast = useToast();

const rows = ref<Anggota[]>([]);
const ringkasan = ref<Ringkasan>({
  total: 0, aktif: 0, berhutang: 0, simpanan: 0, hutang: 0, cicilan: 0,
});
const loading = ref(false);
const kataKunci = ref("");
const statusFilter = ref("1");
const page = ref(1);
const limit = 25;
const total = ref(0);
const totalPages = ref(1);
const totals = ref({ simpanan: 0, hutang: 0, cicilan: 0 });

let timer: ReturnType<typeof setTimeout> | null = null;

const num = (v: unknown): number => {
  const n = Number(v);
  return isNaN(n) ? 0 : n;
};
const fmt = (v: number) => formatNumber(Math.round(num(v)));

function fmtTanggal(v?: string) {
  if (!v) return "-";
  const d = new Date(v);
  if (isNaN(d.getTime())) return String(v);
  return d.toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" });
}

const adaFilter = computed(() => kataKunci.value.trim() !== "" || statusFilter.value !== "");

async function muatRingkasan() {
  try {
    const { data } = await api.get("/koperasi/summary");
    ringkasan.value = data.data || ringkasan.value;
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal memuat ringkasan koperasi"));
  }
}

async function muatData() {
  loading.value = true;
  try {
    const { data } = await api.get("/koperasi/anggota", {
      params: {
        q: kataKunci.value.trim(),
        status: statusFilter.value,
        page: page.value,
        limit,
      },
    });
    const d = data.data || {};
    rows.value = d.rows || [];
    total.value = num(d.total);
    totalPages.value = num(d.totalPages) || 1;
    totals.value = d.totals
      ? {
          simpanan: num(d.totals.simpanan),
          hutang: num(d.totals.hutang),
          cicilan: num(d.totals.cicilan),
        }
      : {
          simpanan: rows.value.reduce((s, r) => s + num(r.simpanan), 0),
          hutang: rows.value.reduce((s, r) => s + num(r.hutang), 0),
          cicilan: rows.value.reduce((s, r) => s + num(r.cicilan), 0),
        };
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal memuat anggota koperasi"));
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
watch(statusFilter, cariSekarang);
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer);
});

function pindahHalaman(p: number) {
  if (p < 1 || p > totalPages.value || p === page.value) return;
  page.value = p;
  void muatData();
}

/* ---------------- Edit / Tambah ---------------- */
const editOpen = ref(false);
const editMode = ref<"create" | "edit">("edit");
const saving = ref(false);
const form = reactive({
  nik: "",
  nama: "",
  simpanan: 0,
  hutang: 0,
  cicilan: 0,
  status: 1,
  keterangan: "",
});

function resetForm() {
  form.nik = "";
  form.nama = "";
  form.simpanan = 0;
  form.hutang = 0;
  form.cicilan = 0;
  form.status = 1;
  form.keterangan = "";
}

function bukaTambah() {
  editMode.value = "create";
  resetForm();
  editOpen.value = true;
}

function bukaEdit(r: Anggota) {
  editMode.value = "edit";
  form.nik = r.nik;
  form.nama = r.nama_karyawan || r.nama;
  form.simpanan = num(r.simpanan);
  form.hutang = num(r.hutang);
  form.cicilan = num(r.cicilan);
  form.status = num(r.status);
  form.keterangan = r.keterangan || "";
  editOpen.value = true;
}

async function simpanForm() {
  if (!form.nik.trim()) {
    toast.warning("NIK wajib diisi");
    return;
  }
  saving.value = true;
  try {
    if (editMode.value === "create") {
      await api.post("/koperasi/anggota", {
        nik: form.nik.trim(),
        nama: form.nama.trim(),
        simpanan: num(form.simpanan),
        hutang: num(form.hutang),
        cicilan: num(form.cicilan),
        keterangan: form.keterangan,
      });
      toast.success("Anggota koperasi berhasil ditambahkan");
    } else {
      await api.put(`/koperasi/anggota/${encodeURIComponent(form.nik)}`, {
        nama: form.nama.trim(),
        simpanan: num(form.simpanan),
        hutang: num(form.hutang),
        cicilan: num(form.cicilan),
        status: form.status ? 1 : 0,
        keterangan: form.keterangan,
      });
      toast.success("Data anggota koperasi berhasil disimpan");
    }
    editOpen.value = false;
    await Promise.all([muatData(), muatRingkasan()]);
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal menyimpan data anggota"));
  } finally {
    saving.value = false;
  }
}

/* ---------------- Detail riwayat ---------------- */
const detailOpen = ref(false);
const detailLoading = ref(false);
const detailNama = ref("");
const detailNik = ref("");
const detailRows = ref<Transaksi[]>([]);

async function bukaDetail(r: Anggota) {
  detailNik.value = r.nik;
  detailNama.value = r.nama_karyawan || r.nama;
  detailRows.value = [];
  detailOpen.value = true;
  detailLoading.value = true;
  try {
    const { data } = await api.get("/koperasi/transaksi", {
      params: { nik: r.nik, limit: 100 },
    });
    detailRows.value = data.data?.rows || [];
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal memuat riwayat transaksi"));
  } finally {
    detailLoading.value = false;
  }
}

/* ---------------- Import Excel ---------------- */
const importOpen = ref(false);
const importFile = ref<File | null>(null);
const importMode = ref<"merge" | "reset">("merge");
const importing = ref(false);
const importHasil = ref<any>(null);

function bukaImport() {
  importFile.value = null;
  importMode.value = "merge";
  importHasil.value = null;
  importOpen.value = true;
}

function pilihFile(e: Event) {
  const input = e.target as HTMLInputElement;
  importFile.value = input.files?.[0] || null;
  importHasil.value = null;
}

async function prosesImport() {
  if (!importFile.value) {
    toast.warning("Pilih file Excel terlebih dahulu");
    return;
  }
  if (importMode.value === "reset" && !window.confirm(
    "Mode RESET akan menghapus seluruh anggota & riwayat transaksi koperasi sebelum import. Lanjutkan?"
  )) {
    return;
  }
  importing.value = true;
  try {
    const fd = new FormData();
    fd.append("file", importFile.value);
    fd.append("mode", importMode.value);
    const { data } = await api.post("/koperasi/import", fd);
    importHasil.value = data.data;
    toast.success(data.message || "Import koperasi berhasil");
    page.value = 1;
    await Promise.all([muatData(), muatRingkasan()]);
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal import file koperasi"));
  } finally {
    importing.value = false;
  }
}

onMounted(() => {
  void muatRingkasan();
  void muatData();
});
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h2 class="page-title">Koperasi - Anggota</h2>
        <div class="page-sub">Saldo simpanan pokok, hutang &amp; cicilan anggota koperasi</div>
      </div>
    </div>

    <div class="summary-strip">
      <div class="sum-item">
        <span class="sum-icon total"><MsIcon name="group" :size="15" /></span>
        <b>{{ fmt(ringkasan.total) }}</b> Anggota
      </div>
      <div class="sum-item">
        <span class="sum-icon masuk"><MsIcon name="savings" :size="15" /></span>
        <b>{{ fmt(ringkasan.simpanan) }}</b> Total Simpanan
      </div>
      <div class="sum-item">
        <span class="sum-icon potong"><MsIcon name="account_balance" :size="15" /></span>
        <b>{{ fmt(ringkasan.hutang) }}</b> Sisa Hutang
      </div>
      <div class="sum-item">
        <span class="sum-icon lembur"><MsIcon name="event_repeat" :size="15" /></span>
        <b>{{ fmt(ringkasan.cicilan) }}</b> Cicilan / Bulan
      </div>
      <div class="sum-item">
        <span class="sum-icon total"><MsIcon name="warning" :size="15" /></span>
        <b>{{ fmt(ringkasan.berhutang) }}</b> Anggota Berhutang
      </div>
    </div>

    <div class="toolbar">
      <div class="toolbar-left">
        <div class="search-box">
          <MsIcon name="search" :size="14" />
          <input v-model="kataKunci" type="text" placeholder="Cari NIK / nama anggota..." />
          <button v-if="kataKunci" class="search-clear" title="Hapus pencarian" @click="kataKunci = ''">
            <MsIcon name="close" :size="13" />
          </button>
        </div>
        <select v-model="statusFilter" class="filter-select">
          <option value="1">Aktif</option>
          <option value="0">Nonaktif</option>
          <option value="">Semua Status</option>
        </select>
        <button class="btn" :disabled="loading" @click="muatData">
          <MsIcon name="refresh" :size="15" /> {{ loading ? "Memuat..." : "Refresh" }}
        </button>
      </div>
      <div class="toolbar-right">
        <button class="btn" @click="bukaImport">
          <MsIcon name="upload_file" :size="15" /> Import Excel
        </button>
        <button class="btn primary" @click="bukaTambah">
          <MsIcon name="person_add" :size="15" /> Tambah Anggota
        </button>
      </div>
    </div>

    <div class="table-card">
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th class="c" style="width: 42px">No</th>
              <th style="width: 115px">NIK</th>
              <th style="width: 180px">Nama</th>
              <th style="width: 200px">Unit</th>
              <th style="width: 140px">Jabatan</th>
              <th class="r" style="width: 120px">Simpanan Pokok</th>
              <th class="r" style="width: 120px">Sisa Hutang</th>
              <th class="r" style="width: 110px">Cicilan / Bln</th>
              <th class="c" style="width: 82px">Status</th>
              <th class="c" style="width: 130px">Aksi</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="loading">
              <td colspan="10" class="row-empty">Memuat data...</td>
            </tr>
            <tr v-else-if="rows.length === 0">
              <td colspan="10" class="row-empty">
                {{ adaFilter ? "Tidak ada anggota yang cocok dengan filter." : "Belum ada anggota. Import Excel terlebih dahulu." }}
              </td>
            </tr>
            <tr v-for="(r, i) in rows" :key="r.nik">
              <td class="c">{{ (page - 1) * limit + i + 1 }}</td>
              <td>{{ r.nik }}</td>
              <td :title="r.nama_karyawan || r.nama">{{ r.nama_karyawan || r.nama }}</td>
              <td :title="r.unit">{{ r.unit || "-" }}</td>
              <td :title="r.jabatan">{{ r.jabatan || "-" }}</td>
              <td class="r">{{ fmt(r.simpanan) }}</td>
              <td class="r" :class="{ 'txt-danger': num(r.hutang) > 0 }">{{ fmt(r.hutang) }}</td>
              <td class="r">{{ fmt(r.cicilan) }}</td>
              <td class="c">
                <span class="status-badge" :class="num(r.status) === 1 ? 'aktif' : 'nonaktif'">
                  {{ num(r.status) === 1 ? "Aktif" : "Nonaktif" }}
                </span>
              </td>
              <td class="c">
                <button class="mini-btn" title="Riwayat transaksi" @click="bukaDetail(r)">
                  <MsIcon name="history" :size="14" />
                </button>
                <button class="mini-btn" title="Edit anggota" @click="bukaEdit(r)">
                  <MsIcon name="edit" :size="14" />
                </button>
              </td>
            </tr>
          </tbody>
          <tfoot v-if="rows.length > 0">
            <tr>
              <td colspan="5" class="r strong">TOTAL SEMUA</td>
              <td class="r strong">{{ fmt(totals.simpanan) }}</td>
              <td class="r strong">{{ fmt(totals.hutang) }}</td>
              <td class="r strong">{{ fmt(totals.cicilan) }}</td>
              <td colspan="2"></td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div class="table-foot">
        <span class="table-note-inline">
          <MsIcon name="info" :size="13" />
          {{ total }} anggota. Cicilan per bulan dipakai sebagai potongan angsuran di Proses Gaji.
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

    <!-- Dialog import -->
    <v-dialog v-model="importOpen" max-width="520" persistent>
      <v-card rounded="false">
        <v-card-title class="text-body-1 font-weight-bold">Import Excel Koperasi</v-card-title>
        <v-card-text class="text-body-2">
          <div class="mb-2">
            Format kolom: <b>Nama</b> | <b>Saldo simpanan pokok</b> | <b>Saldo Hutang</b> |
            <b>Default Cicilan</b> | <b>NIK</b>.
          </div>
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            class="file-input"
            @change="pilihFile"
          />          <v-radio-group v-model="importMode" density="compact" hide-details class="mt-1">
            <v-radio value="merge">
              <template #label>
                <span>Gabung / perbarui (saldo sesuai Excel)</span>
              </template>
            </v-radio>
            <v-radio value="reset">
              <template #label>
                <span class="txt-danger">Reset: hapus semua anggota &amp; riwayat lalu import ulang</span>
              </template>
            </v-radio>
          </v-radio-group>
          <div v-if="importHasil" class="import-hasil">
            <div><b>{{ importHasil.total }}</b> baris diproses, <b>{{ importHasil.inserted }}</b> baru,
              <b>{{ importHasil.updated }}</b> diperbarui.</div>
            <div v-if="importHasil.missingKaryawan?.length">
              {{ importHasil.missingKaryawan.length }} NIK tidak ada di master karyawan (tetap diimport).
            </div>
          </div>
        </v-card-text>
        <v-card-actions class="px-4 pb-4">
          <v-spacer />
          <v-btn variant="text" rounded="false" @click="importOpen = false">Tutup</v-btn>
          <v-btn color="primary" rounded="false" :loading="importing" @click="prosesImport">
            Import
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Dialog edit/tambah -->
    <v-dialog v-model="editOpen" max-width="520" persistent>
      <v-card rounded="false">
        <v-card-title class="text-body-1 font-weight-bold">
          {{ editMode === "create" ? "Tambah Anggota Koperasi" : "Edit Anggota Koperasi" }}
        </v-card-title>
        <v-card-text>
          <v-text-field
            v-model="form.nik"
            label="NIK"
            density="compact"
            variant="outlined"
            :readonly="editMode === 'edit'"
            class="mb-1"
          />
          <v-text-field v-model="form.nama" label="Nama" density="compact" variant="outlined" class="mb-1" />
          <div class="field-grid">
            <div>
              <label class="lbl">Saldo Simpanan Pokok</label>
              <CurrencyInput v-model="form.simpanan" class="dialog-money" />
            </div>
            <div>
              <label class="lbl">Sisa Hutang</label>
              <CurrencyInput v-model="form.hutang" class="dialog-money" />
            </div>
            <div>
              <label class="lbl">Cicilan / Bulan</label>
              <CurrencyInput v-model="form.cicilan" class="dialog-money" />
            </div>
            <div>
              <label class="lbl">Status</label>
              <select v-model.number="form.status" class="dialog-select">
                <option :value="1">Aktif</option>
                <option :value="0">Nonaktif</option>
              </select>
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
          <v-btn variant="text" rounded="false" @click="editOpen = false">Batal</v-btn>
          <v-btn color="primary" rounded="false" :loading="saving" @click="simpanForm">Simpan</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Dialog riwayat -->
    <v-dialog v-model="detailOpen" max-width="820">
      <v-card rounded="false">
        <v-card-title class="text-body-1 font-weight-bold">
          Riwayat Koperasi — {{ detailNama }} ({{ detailNik }})
        </v-card-title>
        <v-card-text>
          <div v-if="detailLoading" class="row-empty">Memuat riwayat...</div>
          <div v-else-if="detailRows.length === 0" class="row-empty">
            Belum ada transaksi. Saldo berasal dari data import.
          </div>
          <div v-else class="detail-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th style="width: 100px">Tanggal</th>
                  <th style="width: 150px">Jenis</th>
                  <th class="r" style="width: 120px">Jumlah</th>
                  <th style="width: 100px">Sumber</th>
                  <th>Keterangan</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="t in detailRows" :key="t.id">
                  <td>{{ t.tanggal }}</td>
                  <td>{{ t.jenis_label }}</td>
                  <td class="r">{{ fmt(t.jumlah) }}</td>
                  <td>{{ t.sumber_label }}</td>
                  <td>{{ t.keterangan || "-" }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </v-card-text>
        <v-card-actions class="px-4 pb-4">
          <v-spacer />
          <v-btn variant="text" rounded="false" @click="detailOpen = false">Tutup</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.page-title {
  font-size: 16px;
  font-weight: 900;
  color: var(--ds-primary-dark, #243656);
  margin: 0;
}
.page-sub { font-size: 11px; color: #6b7a90; }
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
  min-width: 130px;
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
.table-card { border: 1px solid var(--ds-border, #b0b8c4); background: #fff; }
.table-scroll { overflow: auto; max-height: 62vh; }
.data-table { width: 100%; border-collapse: collapse; font-size: 11px; }
.data-table th {
  position: sticky;
  top: 0;
  background: var(--ds-primary-dark, #243656);
  color: #fff;
  padding: 6px 6px;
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
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.data-table tbody tr:nth-child(even) { background: #f4f6fa; }
.data-table tbody tr:hover { background: #e9eef7; }
.data-table tfoot td { background: #eef2f9; font-weight: 700; }
.c { text-align: center; }
.r { text-align: right; }
.strong { font-weight: 800; }
.txt-danger { color: #c0392b; }
.row-empty { text-align: center; color: #8a94a3; padding: 24px !important; }
.status-badge { padding: 1px 7px; font-size: 10px; font-weight: 800; border: 1px solid; }
.status-badge.aktif { color: #1e7e34; border-color: #a7d7b3; background: #eaf7ee; }
.status-badge.nonaktif { color: #8a94a3; border-color: #d0d6de; background: #f2f4f7; }
.mini-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 22px;
  margin: 0 1px;
  border: 1px solid #c3ccd8;
  background: #fff;
  color: #33415c;
  cursor: pointer;
}
.mini-btn:hover { background: #eef2f9; }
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
.import-hasil {
  margin-top: 10px;
  padding: 8px 10px;
  border: 1px solid #a7d7b3;
  background: #eaf7ee;
  color: #1e7e34;
  font-size: 11.5px;
}
.file-input {
  display: block;
  width: 100%;
  padding: 7px 8px;
  border: 1px solid #b0b8c4;
  background: #fff;
  font-family: "Plus Jakarta Sans", sans-serif;
  font-size: 11.5px;
  color: #1b2d4a;
  margin-bottom: 10px;
}
.field-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 6px; }
.lbl { display: block; font-size: 10.5px; font-weight: 700; color: #55637a; margin-bottom: 3px; }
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
.detail-scroll { max-height: 60vh; overflow: auto; }
</style>
