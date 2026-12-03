<script setup lang="ts">
import { ref, reactive, computed, onMounted } from "vue";
import { useToast } from "vue-toastification";
import MsIcon from "@/components/MsIcon.vue";
import CurrencyInput from "@/components/CurrencyInput.vue";
import { api, getErrorMessage } from "@/api/axios";
import { formatNumber } from "@/utils/format";

/**
 * Koperasi - Proses Bulanan
 * Khusus unit tanpa Proses Gaji (UD Bina Sarana Medika & PT Kalirejo Makmur).
 * Setiap bulan menambah Simpanan Pokok (default Rp 100.000) dan memotong
 * angsuran hutang sesuai cicilan yang sudah disetting.
 */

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

const toast = useToast();
const now = new Date();
const bulanOptions = BULAN.map((label, i) => ({ label, value: i + 1 }));
const tahunOptions = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1];

const loading = ref(false);
const saving = ref(false);
const sudahProses = ref(0);
const rows = ref<ProsesRow[]>([]);
const kataKunci = ref("");

const filters = reactive({
  periode: now.getMonth() + 1,
  tahun: now.getFullYear(),
  unit: "",
  simpananDefault: 100000,
});

const num = (v: unknown): number => {
  const n = Number(v);
  return isNaN(n) ? 0 : n;
};
const fmt = (v: number) => formatNumber(Math.round(num(v)));

const periodeLabel = computed(() => {
  const b = BULAN[filters.periode - 1] || String(filters.periode);
  return `${b} ${filters.tahun}`;
});

const filteredRows = computed(() => {
  const q = kataKunci.value.trim().toLowerCase();
  if (!q) return rows.value;
  return rows.value.filter(
    (r) =>
      r.nik.toLowerCase().includes(q) ||
      r.nama.toLowerCase().includes(q) ||
      r.unit.toLowerCase().includes(q) ||
      r.jabatan.toLowerCase().includes(q)
  );
});

const total = computed(() => ({
  simpanan: filteredRows.value.reduce((s, r) => s + num(r.simpankoperasi), 0),
  hutang: filteredRows.value.reduce((s, r) => s + num(r.hutang), 0),
  cicilan: filteredRows.value.reduce((s, r) => s + num(r.cicilan), 0),
  angsuran: filteredRows.value.reduce(
    (s, r) => s + Math.min(Math.max(0, num(r.angsuran)), Math.max(0, num(r.hutang))),
    0
  ),
}));

async function muatPreview() {
  loading.value = true;
  try {
    const { data } = await api.get("/koperasi/proses-bulanan", {
      params: {
        periode: filters.periode,
        tahun: filters.tahun,
        unit: filters.unit,
        simpanan: num(filters.simpananDefault),
      },
    });
    const d = data.data || {};
    rows.value = (d.rows || []).map((r: any) => ({
      ...r,
      saldo_simpanan: num(r.saldo_simpanan),
      hutang: num(r.hutang),
      cicilan: num(r.cicilan),
      simpankoperasi: num(r.simpankoperasi),
      angsuran: num(r.angsuran),
    }));
    sudahProses.value = num(d.sudahProses);
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal memuat data proses koperasi bulanan"));
  } finally {
    loading.value = false;
  }
}

function terapkanSimpananSemua() {
  const nominal = Math.max(0, num(filters.simpananDefault));
  for (const r of rows.value) {
    r.simpankoperasi = nominal;
  }
  toast.info(`Simpanan pokok semua anggota disetel ke ${fmt(nominal)}`);
}

async function simpanProses() {
  if (rows.value.length === 0) {
    toast.warning("Tidak ada anggota untuk diproses");
    return;
  }
  const pesan =
    sudahProses.value > 0
      ? `Periode ${periodeLabel.value} sudah memiliki ${sudahProses.value} transaksi proses. Memproses ulang akan memperbarui transaksi periode ini tanpa menggandakan saldo. Lanjutkan?`
      : `Proses koperasi periode ${periodeLabel.value} untuk ${rows.value.length} anggota sekarang?`;
  if (!window.confirm(pesan)) return;

  saving.value = true;
  try {
    const { data } = await api.post("/koperasi/proses-bulanan", {
      periode: filters.periode,
      tahun: filters.tahun,
      unit: filters.unit,
      rows: rows.value.map((r) => ({
        nik: r.nik,
        simpankoperasi: Math.max(0, num(r.simpankoperasi)),
        angsuran: Math.min(Math.max(0, num(r.angsuran)), Math.max(0, num(r.hutang))),
      })),
    });
    toast.success(data.message || "Proses koperasi bulanan berhasil disimpan");
    await muatPreview();
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal menyimpan proses koperasi bulanan"));
  } finally {
    saving.value = false;
  }
}

onMounted(() => {
  void muatPreview();
});
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h2 class="page-title">Koperasi - Proses Bulanan</h2>
        <div class="page-sub">
          Proses bulanan unit non-gaji (UD Bina Sarana Medika &amp; PT Kalirejo Makmur):
          tambah simpanan pokok &amp; potong angsuran hutang
        </div>
      </div>
      <div class="head-actions">
        <div class="period-inline">
          <label>Bulan</label>
          <select v-model.number="filters.periode" @change="muatPreview">
            <option v-for="b in bulanOptions" :key="b.value" :value="b.value">{{ b.label }}</option>
          </select>
          <label>Tahun</label>
          <select v-model.number="filters.tahun" @change="muatPreview">
            <option v-for="t in tahunOptions" :key="t" :value="t">{{ t }}</option>
          </select>
        </div>
        <div class="period-inline">
          <label>Unit</label>
          <select v-model="filters.unit" @change="muatPreview">
            <option value="">Semua (Bina Sarana Medika &amp; Kalirejo Makmur)</option>
            <option value="8">UD Bina Sarana Medika</option>
            <option value="7">PT Kalirejo Makmur</option>
          </select>
        </div>
        <div class="period-inline">
          <label>Simp. Pokok</label>
          <CurrencyInput v-model="filters.simpananDefault" live-format class="head-money" />
          <button type="button" class="mini-apply" title="Terapkan ke semua baris" @click="terapkanSimpananSemua">
            Terapkan
          </button>
        </div>
      </div>
    </div>

    <div class="toolbar">
      <div class="toolbar-left">
        <span class="sum-icon total"><MsIcon name="event_repeat" :size="14" /></span>
        <b>Periode {{ periodeLabel }}</b>
        <span class="badge" :class="sudahProses > 0 ? 'ok' : 'muted'">
          {{ sudahProses > 0 ? `Sudah diproses: ${sudahProses} transaksi` : "Belum diproses" }}
        </span>
        <div class="search-box">
          <MsIcon name="search" :size="14" />
          <input v-model="kataKunci" type="text" placeholder="Cari NIK / nama / unit..." />
          <button v-if="kataKunci" class="search-clear" title="Hapus pencarian" @click="kataKunci = ''">
            <MsIcon name="close" :size="13" />
          </button>
        </div>
      </div>
      <div class="toolbar-right">
        <button class="btn" :disabled="loading" @click="muatPreview">
          <MsIcon name="refresh" :size="15" /> {{ loading ? "Memuat..." : "Muat Ulang" }}
        </button>
        <button
          class="btn primary"
          :disabled="saving || loading || rows.length === 0"
          @click="simpanProses"
        >
          <MsIcon name="save" :size="15" /> {{ saving ? "Menyimpan..." : "Proses & Simpan" }}
        </button>
      </div>
    </div>

    <div class="summary-strip">
      <div class="sum-item">
        <span class="sum-icon total"><MsIcon name="group" :size="15" /></span>
        <b>{{ filteredRows.length }}</b> Anggota
      </div>
      <div class="sum-item">
        <span class="sum-icon masuk"><MsIcon name="savings" :size="15" /></span>
        <b>{{ fmt(total.simpanan) }}</b> Total Simpanan Pokok
      </div>
      <div class="sum-item">
        <span class="sum-icon potong"><MsIcon name="account_balance" :size="15" /></span>
        <b>{{ fmt(total.hutang) }}</b> Sisa Hutang
      </div>
      <div class="sum-item">
        <span class="sum-icon lembur"><MsIcon name="payments" :size="15" /></span>
        <b>{{ fmt(total.angsuran) }}</b> Total Potong Angsuran
      </div>
    </div>

    <div class="table-card">
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th class="c" style="width: 42px">No</th>
              <th style="width: 115px">NIK</th>
              <th style="width: 190px">Nama</th>
              <th style="width: 200px">Unit</th>
              <th style="width: 140px">Jabatan</th>
              <th class="r" style="width: 130px">Simpanan Pokok</th>
              <th class="r" style="width: 120px">Sisa Hutang</th>
              <th class="r" style="width: 115px">Cicilan / Bln</th>
              <th class="r" style="width: 130px">Potong Angsuran</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="loading">
              <td colspan="9" class="row-empty">Memuat anggota koperasi...</td>
            </tr>
            <tr v-else-if="filteredRows.length === 0">
              <td colspan="9" class="row-empty">
                Tidak ada anggota koperasi aktif di unit yang dipilih.
              </td>
            </tr>
            <tr v-for="(r, idx) in filteredRows" :key="r.nik">
              <td class="c">{{ idx + 1 }}</td>
              <td>{{ r.nik }}</td>
              <td :title="r.nama">{{ r.nama }}</td>
              <td :title="r.unit">{{ r.unit }}</td>
              <td :title="r.jabatan">{{ r.jabatan || "-" }}</td>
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
          <tfoot v-if="filteredRows.length > 0">
            <tr>
              <td colspan="5" class="r strong">TOTAL</td>
              <td class="r strong">{{ fmt(total.simpanan) }}</td>
              <td class="r strong">{{ fmt(total.hutang) }}</td>
              <td class="r strong">{{ fmt(total.cicilan) }}</td>
              <td class="r strong">{{ fmt(total.angsuran) }}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div class="table-foot">
        <span class="table-note-inline">
          <MsIcon name="info" :size="13" />
          Hasil proses tercatat di menu <b>Koperasi - Transaksi</b> (sumber <b>Proses Bulanan</b>)
          dan otomatis memperbarui saldo simpanan &amp; hutang di <b>Koperasi - Anggota</b>.
          Memproses ulang periode yang sama akan mengganti data proses periode tersebut (tidak menggandakan saldo).
        </span>
      </div>
    </div>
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
.head-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.period-inline {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  background: #fff;
  border: 1px solid var(--ds-border, #b0b8c4);
  font-size: 11px;
  color: #55637a;
}
.period-inline label { font-weight: 700; white-space: nowrap; }
.period-inline select {
  height: 24px;
  border: 1px solid #c3ccd8;
  padding: 0 5px;
  font-size: 11.5px;
  font-family: "Plus Jakarta Sans", sans-serif;
  color: #1b2d4a;
  background: #fff;
  outline: none;
}
.head-money {
  width: 95px;
  height: 24px;
  padding: 0 6px;
  border: 1px solid #c3ccd8;
  text-align: right;
  font-size: 11.5px;
  font-family: "Plus Jakarta Sans", sans-serif;
  color: #1b2d4a;
  outline: none;
}
.mini-apply {
  height: 24px;
  padding: 0 8px;
  border: 1px solid #3b5998;
  background: #3b5998;
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  font-family: "Plus Jakarta Sans", sans-serif;
  cursor: pointer;
}
.mini-apply:hover { background: #2c4472; }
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
.badge { padding: 2px 8px; font-size: 10.5px; font-weight: 700; border: 1px solid rgba(255,255,255,0.3); }
.badge.ok { background: rgba(47, 158, 68, 0.25); border-color: #8ce99a; color: #ebfbee; }
.badge.muted { background: rgba(255, 255, 255, 0.12); color: rgba(255, 255, 255, 0.85); }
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
  width: 190px;
}
.search-box input::placeholder { color: rgba(255, 255, 255, 0.6); }
.search-clear { border: none; background: transparent; color: rgba(255,255,255,0.75); cursor: pointer; display: flex; }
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
.table-scroll { overflow: auto; max-height: 60vh; }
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
.data-table tfoot td { background: #eef2f9; font-weight: 700; }
.c { text-align: center; }
.r { text-align: right; }
.strong { font-weight: 800; }
.txt-danger { color: #c0392b; }
.row-empty { text-align: center; color: #8a94a3; padding: 24px !important; }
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
.table-foot {
  padding: 7px 10px;
  border-top: 1px solid var(--ds-border, #b0b8c4);
  background: #f7f9fc;
}
.table-note-inline { display: flex; align-items: center; gap: 5px; font-size: 10.5px; color: #6b7a90; }
</style>
