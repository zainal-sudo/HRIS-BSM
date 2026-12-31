<script setup lang="ts">
import { ref, reactive, computed, onMounted } from "vue";
import { useToast } from "vue-toastification";
import MsIcon from "@/components/MsIcon.vue";
import CetakSlipGajiResto, { type SlipGajiItem } from "@/components/CetakSlipGajiResto.vue";
import { api, getErrorMessage } from "@/api/axios";
import { formatNumber } from "@/utils/format";
import { sortByKey, nextSort, sortIconName, filterByValueSets, distinctValues, type SortDir } from "@/utils/table";
import ColumnFilterPopup from "@/components/ColumnFilterPopup.vue";
import JSZip from "jszip";
import { exportRowsToXlsx } from "@/utils/excel";
import {
  folderApiTersedia,
  muatFolder,
  simpanFolder,
  pastikanIzinTulis,
  type DirHandle,
} from "@/utils/folderAccess";

/**
 * Proses Gaji Resto — mengikuti Proses Gaji Roti, untuk karyawan unit
 * Wedangan Roso Tresno (unit 16), dengan tambahan input potongan kasbon.
 */

interface RowGaji {
  nik: string;
  nama: string;
  ktp: string;
  jmlanak: number;
  status: string;
  pengecualian: number;
  jmlabsensi: number;
  jabatan: string;
  unit: string;
  hari: number;
  masuk: number;
  potonggaji: number;
  jamlembur: number;
  gajiperhari: number;
  gapok: number;
  lemburperjam: number;
  lembur: number;
  punishment: number;
  koreksi: number;
  kasbon: number;
  rekening: string;
  email: string;
  total: number;
}

const BULAN = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

const toast = useToast();
const slipRef = ref<InstanceType<typeof CetakSlipGajiResto> | null>(null);

const now = new Date();
const filters = reactive({
  periode: now.getMonth() + 1,
  tahun: now.getFullYear(),
  start_date: "",
  end_date: "",
});

const bulanOptions = BULAN.map((label, i) => ({ label, value: i + 1 }));
const tahunOptions = computed(() => {
  const tahun = now.getFullYear();
  return [tahun - 2, tahun - 1, tahun, tahun + 1].map((t) => ({ label: String(t), value: t }));
});

const rows = ref<RowGaji[]>([]);
const loading = ref(false);
const absenLoading = ref(false);
const saving = ref(false);
const adaDataTersimpan = ref<number | null>(null);

/** Sort lokal per kolom (klik judul kolom: asc -> desc -> mati) */
const sortBy = ref<string | null>("nik");
const sortDir = ref<SortDir | null>("asc");

function toggleSort(key: string) {
  const s = nextSort(sortBy.value, sortDir.value, key);
  sortBy.value = s.key;
  sortDir.value = s.dir;
}

function sortIcon(key: string) {
  return sortIconName(key, sortBy.value, sortDir.value);
}

/** Kolom kiri yang di-freeze saat grid digeser ke kanan */
function frozenCls(key: string) {
  if (key === "nik") return "frozen frozen-2";
  if (key === "nama") return "frozen frozen-3";
  return "";
}

/** Tahan urutan & filter saat sel sedang diedit agar input tidak berpindah/menghilang. */
const editing = ref(false);
let editingTimer: ReturnType<typeof setTimeout> | undefined;
function mulaiEdit() {
  if (editingTimer) {
    clearTimeout(editingTimer);
    editingTimer = undefined;
  }
  editing.value = true;
}
function selesaiEdit() {
  if (editingTimer) clearTimeout(editingTimer);
  editingTimer = setTimeout(() => {
    editing.value = false;
  }, 250);
}
/** Baris yang sedang aktif diedit (sorotan hanya selama sel di baris itu difokuskan). */
const activeNik = ref<string | null>(null);
function onRowFocusIn(nik: string) {
  activeNik.value = nik;
}
function onRowFocusOut(e: FocusEvent, nik: string) {
  const next = e.relatedTarget as Node | null;
  const row = e.currentTarget as HTMLElement | null;
  if (next && row && row.contains(next)) return;
  if (activeNik.value === nik) activeNik.value = null;
}
let frozenRows: RowGaji[] | null = null;

const sortedRows = computed(() => {
  if (editing.value && frozenRows) return frozenRows;
  const base = filteredRows.value;
  const hasil =
    !sortBy.value || !sortDir.value
      ? base
      : sortByKey(base, sortBy.value, sortDir.value, (r, k) => r[k as keyof RowGaji]);
  frozenRows = hasil;
  return hasil;
});

/** Pencarian lokal: NIK, nama, jabatan, unit, rekening */
const kataKunci = ref("");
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

async function fetchDistinct(key: string): Promise<(string | number)[]> {
  return distinctValues(rows.value, key, (r, k) => r[k as keyof RowGaji]);
}

function applyFilterSet(key: string, values: string[]) {
  if (values.length === 0) {
    delete filterSets[key];
  } else {
    filterSets[key] = values;
  }
  openFilterKey.value = null;
}

function clearColFilters() {
  for (const k of Object.keys(filterSets)) delete filterSets[k];
}

const filterKeys = computed(() => sortableColumns.map((c) => c.key as string));

const filteredRows = computed(() => {
  let list = filterByValueSets(rows.value, filterSets, filterKeys.value, (r, k) => r[k as keyof RowGaji]);
  const k = kataKunci.value.trim().toLowerCase();
  if (!k) return list;
  return list.filter((r) =>
    [r.nik, r.nama, r.jabatan, r.unit, r.rekening].some((v) =>
      String(v || "").toLowerCase().includes(k)
    )
  );
});

const konfirmasiJumlah = ref(0);
const simpanDialog = ref(false);
const simpanOke = ref(false);
const pdfExport = reactive({ jalan: false, sudah: 0, total: 0 });

const num = (v: unknown): number => {
  const n = Number(v);
  return isNaN(n) ? 0 : n;
};

const isLeader = (jabatan: string): boolean => String(jabatan || "").toUpperCase().includes("LEADER");

/** Lembur & total mengikuti rumus roti + potongan kasbon */
function recalc(r: RowGaji) {
  r.lembur = num(r.jamlembur) * num(r.lemburperjam);
  const potKasbon = Math.max(0, num(r.kasbon));
  const dasar = isLeader(r.jabatan)
    ? num(r.gapok) + r.lembur + num(r.koreksi)
    : r.lembur + num(r.gajiperhari) * num(r.masuk) - num(r.punishment) + num(r.koreksi);
  r.total = dasar - potKasbon;
}

const namaBulan = computed(() => BULAN[filters.periode - 1] || "");
const periodeLabel = computed(() => `${namaBulan.value} ${filters.tahun}`);
const slipRows = computed(() => sortedRows.value as unknown as SlipGajiItem[]);

const total = computed(() => {
  const t = {
    masuk: 0,
    potonggaji: 0,
    jamlembur: 0,
    gapok: 0,
    lembur: 0,
    punishment: 0,
    koreksi: 0,
    kasbon: 0,
    total: 0,
  };
  for (const r of sortedRows.value) {
    t.masuk += num(r.masuk);
    t.potonggaji += num(r.potonggaji);
    t.jamlembur += num(r.jamlembur);
    t.gapok += num(r.gapok);
    t.lembur += num(r.lembur);
    t.punishment += num(r.punishment);
    t.koreksi += num(r.koreksi);
    t.kasbon += Math.max(0, num(r.kasbon));
    t.total += num(r.total);
  }
  return t;
});

const fmt = (v: number, dec = 0) =>
  formatNumber(Number(v.toFixed(dec)));

/**
 * Cutoff absensi: 21 bulan sebelumnya s/d 20 bulan terpilih.
 * Gaji periode 9/2026 memakai absensi 21/08/2026 - 20/09/2026.
 */
function setDefaultRange() {
  const blnLalu = new Date(filters.tahun, filters.periode - 2, 1);
  filters.start_date =
    `${blnLalu.getFullYear()}-${String(blnLalu.getMonth() + 1).padStart(2, "0")}-21`;
  filters.end_date = `${filters.tahun}-${String(filters.periode).padStart(2, "0")}-20`;
}

const rangeLabel = computed(() =>
  filters.start_date && filters.end_date ? `${filters.start_date} s/d ${filters.end_date}` : "-"
);

/** Tombol untuk mengembalikan ke cutoff resmi (21 s/d 20) */
function pakaiCutoff() {
  setDefaultRange();
  toast.info(`Rentang absensi disetel ke cutoff ${rangeLabel.value}`);
}

function kosongkanGrid() {
  rows.value = [];
  adaDataTersimpan.value = null;
}

/** 1. Muat daftar karyawan aktif unit Resto */
async function muatKaryawan() {
  loading.value = true;
  try {
    const { data } = await api.get("/gaji-resto/karyawan", {
      params: { start_date: filters.start_date, end_date: filters.end_date },
    });
    const list: any[] = data.data || [];
    rows.value = list.map((d) => {
      const r: RowGaji = {
        nik: d.nik,
        nama: d.nama,
        ktp: (d.ktp || "").trim(),
        jmlanak: num(d.jmlanak),
        status: d.status || "",
        pengecualian: num(d.pengecualian),
        jmlabsensi: num(d.jmlabsensi),
        jabatan: d.jabatan || "",
        unit: d.unit || "",
        hari: 0,
        masuk: 0,
        potonggaji: 0,
        jamlembur: 0,
        gajiperhari: num(d.gajiperhari),
        gapok: num(d.gapok),
        lemburperjam: num(d.lemburperjam),
        lembur: 0,
        punishment: 0,
        koreksi: 0,
        kasbon: 0,
        rekening: (d.rekening || "").trim(),
        email: (d.email || "").trim(),
        total: 0,
      };
      recalc(r);
      return r;
    });
    adaDataTersimpan.value = null;
    toast.success(`${rows.value.length} karyawan Resto dimuat`);
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal memuat data karyawan"));
  } finally {
    loading.value = false;
  }
}

/** 2. Hitung dari absensi (rekap_absensiv2) */
async function hitungAbsensi() {
  if (rows.value.length === 0) {
    toast.warning("Muat data karyawan terlebih dahulu");
    return;
  }
  if (!filters.start_date || !filters.end_date) {
    toast.warning("Tentukan rentang tanggal absensi");
    return;
  }
  if (filters.start_date > filters.end_date) {
    toast.warning("Tanggal awal tidak boleh melewati tanggal akhir");
    return;
  }

  absenLoading.value = true;
  try {
    const { data } = await api.get("/gaji-resto/absensi", {
      params: { start_date: filters.start_date, end_date: filters.end_date },
    });
    const list: any[] = data.data || [];
    const peta = new Map(rows.value.map((r) => [r.nik, r]));

    let cocok = 0;
    for (const a of list) {
      const r = peta.get(a.nik);
      if (!r) continue;
      r.masuk = num(a.masuk);
      r.potonggaji = num(a.potonggaji);
      r.jamlembur = num(a.jamlembur);
      r.hari = num(r.masuk) + num(r.potonggaji);
      if (a.jmlabsensi !== undefined) r.jmlabsensi = num(a.jmlabsensi);
      recalc(r);
      cocok += 1;
    }

    const takCocok = list.length - cocok;
    toast.success(
      `Absensi terproses untuk ${cocok} karyawan` +
        (takCocok > 0 ? `, ${takCocok} tidak ada di grid` : "")
    );
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal menghitung absensi"));
  } finally {
    absenLoading.value = false;
  }
}

/** 3. Muat data yang sudah tersimpan */
async function muatTersimpan() {
  loading.value = true;
  try {
    const { data } = await api.get("/gaji-resto", {
      params: { periode: filters.periode, tahun: filters.tahun },
    });
    const list: any[] = data.data?.rows || [];
    rows.value = list.map((d) => {
      const r: RowGaji = {
        nik: d.nik,
        nama: d.nama,
        ktp: (d.ktp || "").trim(),
        jmlanak: num(d.jmlanak),
        status: d.status || "",
        pengecualian: num(d.pengecualian),
        jmlabsensi: num(d.jmlabsensi),
        jabatan: d.jabatan || "",
        unit: d.unit || "",
        hari: num(d.hari),
        masuk: num(d.masuk),
        potonggaji: num(d.potonggaji),
        jamlembur: num(d.jamlembur),
        gajiperhari: num(d.gajiperhari),
        gapok: num(d.gapok),
        lemburperjam: num(d.lemburperjam),
        lembur: num(d.lembur),
        punishment: num(d.punishment),
        koreksi: num(d.koreksi),
        kasbon: num(d.kasbon),
        rekening: (d.rekening || "").trim(),
        email: (d.email || "").trim(),
        total: num(d.total),
      };
      recalc(r);
      return r;
    });
    adaDataTersimpan.value = list.length;

    if (list.length === 0) {
      toast.info(`Belum ada data gaji tersimpan untuk periode ${periodeLabel.value}`);
    } else {
      toast.success(`${list.length} data gaji periode ${periodeLabel.value} dimuat`);
    }
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal memuat data tersimpan"));
  } finally {
    loading.value = false;
  }
}

/** Cek apakah periode ini sudah punya data (untuk peringatan sebelum simpan) */
async function cekTersimpan(): Promise<number> {
  try {
    const { data } = await api.get("/gaji-resto", {
      params: { periode: filters.periode, tahun: filters.tahun },
    });
    const jml = data.data?.jumlah || 0;
    adaDataTersimpan.value = jml;
    return jml;
  } catch {
    return 0;
  }
}

async function mintaSimpan() {
  if (rows.value.length === 0) {
    toast.warning("Tidak ada data untuk disimpan");
    return;
  }
  konfirmasiJumlah.value =
    adaDataTersimpan.value === null ? await cekTersimpan() : adaDataTersimpan.value;
  simpanDialog.value = true;
}

/** 4. Simpan: hapus periode lama lalu insert ulang (1 transaksi di server) */
async function simpan() {
  if (!simpanOke.value) return;
  simpanOke.value = false;
  simpanDialog.value = false;

  saving.value = true;
  try {
    const payload = {
      periode: filters.periode,
      tahun: filters.tahun,
      rows: rows.value.map((r) => ({
        nik: r.nik,
        nama: r.nama,
        jabatan: r.jabatan,
        masuk: num(r.masuk),
        potonggaji: num(r.potonggaji),
        jamlembur: num(r.jamlembur),
        gajiperhari: num(r.gajiperhari),
        gapok: num(r.gapok),
        lemburperjam: num(r.lemburperjam),
        punishment: num(r.punishment),
        koreksi: num(r.koreksi),
        kasbon: Math.max(0, num(r.kasbon)),
      })),
    };
    const { data } = await api.post("/gaji-resto/simpan", payload);
    adaDataTersimpan.value = data.data?.jumlah ?? rows.value.length;
    toast.success(data.message || "Data gaji berhasil disimpan");
    await muatTersimpan();
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal menyimpan data gaji"));
  } finally {
    saving.value = false;
  }
}

async function exportExcel() {
  if (sortedRows.value.length === 0) return;
  const columns = [
    "NIK", "Nama", "KTP", "Jml Anak", "Status", "Jml Absensi", "Jabatan", "Unit", "Masuk", "Potong Gaji", "Jam Lembur",
    "Gaji per Hari", "Gaji Pokok", "Lembur per Jam", "Lembur", "Punishment", "Koreksi Bln Lalu", "Kasbon", "Rekening", "Total",
  ];
  try {
    await exportRowsToXlsx(
      columns.map((label) => ({ label })),
      sortedRows.value.map((r) => [
        r.nik, r.nama, r.ktp, num(r.jmlanak), r.status, num(r.jmlabsensi), r.jabatan, r.unit, num(r.masuk), num(r.potonggaji), num(r.jamlembur),
        num(r.gajiperhari), num(r.gapok), num(r.lemburperjam), num(r.lembur), num(r.punishment),
        num(r.koreksi), Math.max(0, num(r.kasbon)), r.rekening, num(r.total),
      ]),
      `gaji-resto_${filters.tahun}_${String(filters.periode).padStart(2, "0")}`
    );
    toast.success(`${sortedRows.value.length} baris berhasil di-export ke Excel`);
  } catch {
    toast.error("Gagal export Excel");
  }
}

function cetakSlip(list: SlipGajiItem[]) {
  if (list.length === 0) {
    toast.warning("Tidak ada slip untuk dicetak");
    return;
  }
  const ok = slipRef.value?.print(list);
  if (!ok) toast.warning("Popup cetak diblokir browser, izinkan pop-up untuk situs ini");
}

function cetakSemua() {
  cetakSlip(slipRows.value);
}

/** Export semua slip di grid ke PDF, satu file per NIK */
async function exportSemuaPdf() {
  if (sortedRows.value.length === 0) {
    toast.warning("Tidak ada data untuk di-export");
    return;
  }

  if (!folderApiTersedia()) {
    return exportLewatUnduhan();
  }

  let dir = await muatFolder();
  if (!dir) {
    toast.info("Pada dialog yang muncul, pilih folder D:\\program\\hrd\\report");
    try {
      dir = (await window.showDirectoryPicker?.({ id: "gaji-roti-pdf", mode: "readwrite" })) || null;
    } catch {
      return;
    }
    if (!dir) return;
    await simpanFolder(dir);
  }
  if (!(await pastikanIzinTulis(dir))) {
    toast.error("Izin tulis ke folder ditolak browser");
    return;
  }

  pdfExport.jalan = true;
  pdfExport.sudah = 0;
  pdfExport.total = sortedRows.value.length;
  let gagal = 0;
  for (const r of sortedRows.value) {
    try {
      const item = slipDari(r);
      const hasil = await slipRef.value?.renderPdfBlob(item);
      if (!hasil) throw new Error("gagal render");
      const fh = await (dir as DirHandle).getFileHandle(hasil.filename, { create: true });
      const w = await fh.createWritable();
      await w.write(hasil.blob);
      await w.close();
    } catch {
      gagal += 1;
    }
    pdfExport.sudah += 1;
  }
  pdfExport.jalan = false;
  const ok = pdfExport.total - gagal;
  if (gagal === 0) {
    toast.success(`${ok} file PDF tersimpan di D:\\program\\hrd\\report`);
  } else {
    toast.warning(`${ok} file tersimpan, ${gagal} gagal dari ${pdfExport.total} karyawan`);
  }
}

/** Cadangan: unduh semua slip sebagai 1 file ZIP */
async function exportLewatUnduhan() {
  if (sortedRows.value.length === 0) return;
  pdfExport.jalan = true;
  pdfExport.sudah = 0;
  pdfExport.total = sortedRows.value.length;
  let gagal = 0;

  const zip = new JSZip();

  for (const r of sortedRows.value) {
    try {
      const item = slipDari(r);
      const hasil = await slipRef.value?.renderPdfBlob(item);
      if (!hasil) throw new Error("gagal render");
      zip.file(hasil.filename, hasil.blob);
    } catch {
      gagal += 1;
    }
    pdfExport.sudah += 1;
  }

  if (pdfExport.total - gagal > 0) {
    const zipBlob = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gaji-resto_${filters.tahun}_${String(filters.periode).padStart(2, "0")}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  pdfExport.jalan = false;
  if (gagal === 0) {
    toast.success(`${pdfExport.total} slip gaji dikemas ke 1 file ZIP dan diunduh.`);
  } else {
    toast.warning(`${pdfExport.total - gagal} slip masuk ZIP, ${gagal} gagal.`);
  }
}

interface HasilEmail {
  nik: string;
  nama: string;
  email: string;
  file: string;
  status: string;
}

/** Kirim slip gaji via email ke tiap karyawan (PDF dilampirkan) */
const emailDialog = ref(false);
const emailSubject = ref("");
const emailMessage = ref("");
const emailHasil = ref<HasilEmail[]>([]);
const emailKirim = reactive({ jalan: false, sudah: 0, total: 0 });
const tesSmtpJalan = ref(false);

async function tesKoneksiSmtp() {
  tesSmtpJalan.value = true;
  try {
    const { data } = await api.get("/gaji-resto/smtp-test");
    toast.success(data.message || "Koneksi SMTP OK");
  } catch (e) {
    toast.error(getErrorMessage(e, "Tes koneksi SMTP gagal"));
  } finally {
    tesSmtpJalan.value = false;
  }
}

const emailAdaAlamat = computed(() => sortedRows.value.filter((r) => r.email.trim() !== "").length);

function bukaEmailDialog() {
  if (sortedRows.value.length === 0) {
    toast.warning("Tidak ada data untuk dikirim");
    return;
  }
  emailSubject.value = `Slip Gaji Resto Periode ${periodeLabel.value}`;
  emailMessage.value =
    `Terlampir slip gaji Anda periode ${periodeLabel.value}. ` +
    "Apabila ada pertanyaan mengenai rincian gaji, silakan hubungi bagian HRD. Terima kasih.";
  emailHasil.value = [];
  emailKirim.jalan = false;
  emailKirim.sudah = 0;
  emailKirim.total = 0;
  emailDialog.value = true;
}

function blobKeBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const s = String(fr.result || "");
      const i = s.indexOf(",");
      resolve(i >= 0 ? s.slice(i + 1) : s);
    };
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}

async function kirimEmailSemua() {
  if (!emailSubject.value.trim()) {
    toast.warning("Subjek email wajib diisi");
    return;
  }
  emailKirim.jalan = true;
  emailKirim.sudah = 0;
  emailKirim.total = sortedRows.value.length;
  emailHasil.value = [];

  for (const r of sortedRows.value) {
    const item = slipDari(r);
    try {
      const pdf = await slipRef.value?.renderPdfBlob(item);
      if (!pdf) throw new Error("Gagal membuat PDF");
      const { data } = await api.post("/gaji-resto/kirim-slip", {
        nik: r.nik,
        subject: emailSubject.value.trim(),
        message: emailMessage.value,
        filename: pdf.filename,
        pdfBase64: await blobKeBase64(pdf.blob),
      });
      emailHasil.value.push({
        nik: r.nik,
        nama: r.nama,
        email: data.data?.email || r.email,
        file: pdf.filename,
        status: "Berhasil",
      });
    } catch (e) {
      emailHasil.value.push({
        nik: r.nik,
        nama: r.nama,
        email: r.email || "-",
        file: "",
        status: getErrorMessage(e, "Gagal"),
      });
    }
    emailKirim.sudah += 1;
  }
  emailKirim.jalan = false;

  const ok = emailHasil.value.filter((h) => h.status === "Berhasil").length;
  if (ok === emailKirim.total) {
    toast.success(`Semua ${ok} email slip gaji berhasil dikirim`);
  } else {
    toast.warning(`${ok} berhasil, ${emailKirim.total - ok} gagal dari ${emailKirim.total} karyawan`);
  }
}

const sortableColumns = [
  { key: "nik", label: "NIK", width: "100px", align: "" },
  { key: "nama", label: "Nama", width: "170px", align: "" },
  { key: "ktp", label: "KTP", width: "120px", align: "" },
  { key: "jmlanak", label: "Jml Anak", width: "80px", align: "c" },
  { key: "status", label: "Status", width: "100px", align: "" },
  { key: "jmlabsensi", label: "Jml Absensi", width: "95px", align: "c" },
  { key: "jabatan", label: "Jabatan", width: "130px", align: "" },
  { key: "unit", label: "Unit", width: "110px", align: "" },
  { key: "masuk", label: "Masuk", width: "70px", align: "c" },
  { key: "potonggaji", label: "Pot. Gaji", width: "80px", align: "c" },
  { key: "jamlembur", label: "Jam Lembur", width: "90px", align: "c" },
  { key: "gajiperhari", label: "Gaji/Hari", width: "100px", align: "r" },
  { key: "gapok", label: "Gaji Pokok", width: "100px", align: "r" },
  { key: "lemburperjam", label: "Lembur/Jam", width: "100px", align: "r" },
  { key: "lembur", label: "Lembur", width: "110px", align: "r" },
  { key: "punishment", label: "Punishment", width: "90px", align: "c" },
  { key: "koreksi", label: "Koreksi Bln Lalu", width: "110px", align: "c" },
  { key: "kasbon", label: "Kasbon", width: "110px", align: "r" },
  { key: "rekening", label: "Rekening", width: "120px", align: "" },
  { key: "total", label: "Total", width: "120px", align: "r" },
] as const;

function slipDari(r: RowGaji): SlipGajiItem {
  return { ...r } as unknown as SlipGajiItem;
}

onMounted(() => {
  setDefaultRange();
});
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h2 class="page-title">Proses Gaji Resto</h2>
        <div class="page-sub">Gaji harian &amp; lembur karyawan unit Resto (Wedangan Roso Tresno) per periode</div>
      </div>
      <div class="head-actions">
        <div class="period-inline">
          <label>Bulan</label>
          <select v-model.number="filters.periode" @change="setDefaultRange">
            <option v-for="b in bulanOptions" :key="b.value" :value="b.value">{{ b.label }}</option>
          </select>
          <label>Tahun</label>
          <select v-model.number="filters.tahun" @change="setDefaultRange">
            <option v-for="t in tahunOptions" :key="t.value" :value="t.value">{{ t.label }}</option>
          </select>
        </div>
        <div class="period-inline">
          <label>Dari</label>
          <input v-model="filters.start_date" type="date" />
          <label>Sampai</label>
          <input v-model="filters.end_date" type="date" />
        </div>
        <button
          class="btn"
          title="Kembalikan rentang ke cutoff resmi: 21 bulan lalu s/d 20 bulan ini"
          @click="pakaiCutoff"
        >
          <MsIcon name="event_repeat" :size="15" /> Cutoff 21-20
        </button>
      </div>
    </div>

    <div class="toolbar">
      <div class="toolbar-left">
        <span class="sum-icon total"><MsIcon name="payments" :size="14" /></span>
        <b>Periode {{ periodeLabel }}</b>
        <span class="badge muted" title="Rentang absensi yang dipakai saat menghitung rekap">
          <MsIcon name="event_repeat" :size="12" /> {{ rangeLabel }}
        </span>
        <span v-if="adaDataTersimpan !== null" class="badge" :class="adaDataTersimpan > 0 ? 'ok' : 'muted'">
          {{ adaDataTersimpan > 0 ? `Tersimpan: ${adaDataTersimpan} karyawan` : "Belum tersimpan" }}
        </span>
        <div class="search-box">
          <MsIcon name="search" :size="14" />
          <input v-model="kataKunci" type="text" placeholder="Cari NIK / nama / jabatan / unit..." />
          <button v-if="kataKunci" class="search-clear" title="Hapus pencarian" @click="kataKunci = ''">
            <MsIcon name="close" :size="13" />
          </button>
        </div>
        <button v-if="hasColFilters" class="btn" title="Hapus semua filter kolom" @click="clearColFilters">
          <MsIcon name="filter_alt_off" :size="14" /> Reset Filter
        </button>
      </div>
      <div class="toolbar-right">
        <button class="btn" :disabled="loading" @click="muatKaryawan">
          <MsIcon name="person_search" :size="15" /> Muat Karyawan
        </button>
        <button class="btn" :disabled="absenLoading || rows.length === 0" @click="hitungAbsensi">
          <MsIcon name="fact_check" :size="15" />
          {{ absenLoading ? "Menghitung..." : "Hitung dari Absensi" }}
        </button>
        <button class="btn" :disabled="loading" @click="muatTersimpan">
          <MsIcon name="history" :size="15" /> Muat Tersimpan
        </button>
        <button class="btn" @click="kosongkanGrid">
          <MsIcon name="filter_list_off" :size="15" /> Kosongkan
        </button>
        <button class="btn" :disabled="rows.length === 0" @click="exportExcel">
          <MsIcon name="download" :size="15" /> Export Excel
        </button>
        <button class="btn" :disabled="rows.length === 0" @click="cetakSemua">
          <MsIcon name="print" :size="15" /> Cetak Semua Slip
        </button>
        <button class="btn" :disabled="pdfExport.jalan || rows.length === 0" @click="exportSemuaPdf">
          <MsIcon name="picture_as_pdf" :size="15" />
          {{ pdfExport.jalan ? `Export PDF ${pdfExport.sudah}/${pdfExport.total}` : "Export Semua PDF" }}
        </button>
        <button class="btn" :disabled="emailKirim.jalan || rows.length === 0" @click="bukaEmailDialog">
          <MsIcon name="send" :size="15" />
          {{ emailKirim.jalan ? `Kirim ${emailKirim.sudah}/${emailKirim.total}` : "Kirim Email" }}
        </button>
        <button class="btn primary" :disabled="saving || rows.length === 0" @click="mintaSimpan">
          <MsIcon name="save" :size="15" /> {{ saving ? "Menyimpan..." : "Simpan" }}
        </button>
      </div>
    </div>

    <div class="summary-strip">
      <div class="sum-item">
        <span class="sum-icon total"><MsIcon name="group" :size="15" /></span>
        <b>{{ sortedRows.length }}</b>&nbsp;Karyawan
        <span v-if="kataKunci.trim() && sortedRows.length !== rows.length" class="filter-hint">
          dari {{ rows.length }}
        </span>
      </div>
      <div class="sum-item">
        <span class="sum-icon masuk"><MsIcon name="how_to_reg" :size="15" /></span>
        <b>{{ fmt(total.masuk) }}</b> Hari Masuk
      </div>
      <div class="sum-item">
        <span class="sum-icon potong"><MsIcon name="cancel" :size="15" /></span>
        <b>{{ fmt(total.potonggaji) }}</b> Hari Potong
      </div>
      <div class="sum-item">
        <span class="sum-icon lembur"><MsIcon name="schedule" :size="15" /></span>
        <b>{{ fmt(total.jamlembur, 1) }}</b> Jam Lembur
      </div>
      <div class="sum-item">
        <span class="sum-icon potong"><MsIcon name="savings" :size="15" /></span>
        <b>{{ fmt(total.kasbon) }}</b> Total Kasbon
      </div>
      <div class="sum-item">
        <span class="sum-icon total"><MsIcon name="payments" :size="15" /></span>
        <b>{{ fmt(total.total) }}</b> Total Gaji
      </div>
    </div>

    <div class="table-card">
      <div class="table-scroll">
        <table class="data-table" @focusin="mulaiEdit" @focusout="selesaiEdit">
          <thead>
            <tr>
              <th class="c frozen frozen-1" style="width: 34px">No</th>
              <th
                v-for="(c, idx) in sortableColumns"
                :key="c.key"
                class="sortable"
                :class="[{ sorted: sortBy === c.key }, c.align, frozenCls(c.key)]"
                :style="{ width: c.width }"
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
                  :class="{ 'align-right': idx > sortableColumns.length / 2 }"
                  :col-label="c.label"
                  :selected="filterSets[c.key] || []"
                  :fetch-values="() => fetchDistinct(c.key)"
                  @apply="(vals) => applyFilterSet(c.key, vals)"
                  @close="openFilterKey = null"
                  @click.stop
                />
              </th>
              <th class="c" style="width: 60px">Aksi</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="loading">
              <td :colspan="22" class="row-empty">Memuat data...</td>
            </tr>
            <tr v-else-if="rows.length === 0">
              <td :colspan="22" class="row-empty">
                Belum ada data. Klik "Muat Karyawan" atau "Muat Tersimpan" untuk periode ini.
              </td>
            </tr>
            <tr
              v-for="(r, i) in sortedRows"
              :key="r.nik"
              :class="{ 'row-highlight': activeNik === r.nik }"
              @focusin="onRowFocusIn(r.nik)"
              @focusout="onRowFocusOut($event, r.nik)"
            >
              <td class="c frozen frozen-1">{{ i + 1 }}</td>
              <td class="frozen frozen-2">{{ r.nik }}</td>
              <td :title="r.nama" class="frozen frozen-3">{{ r.nama }}</td>
              <td>{{ r.ktp || "-" }}</td>
              <td class="c">{{ r.jmlanak }}</td>
              <td>{{ r.status || "-" }}</td>
              <td class="c" :class="{ 'cell-danger': r.pengecualian === 0 && num(r.jmlabsensi) === 0 }" :title="r.pengecualian === 0 && num(r.jmlabsensi) === 0 ? 'Karyawan wajib absen namun tidak memiliki data absensi pada periode ini' : ''">{{ r.jmlabsensi }}</td>
              <td :title="r.jabatan">
                {{ r.jabatan }}
                <span v-if="isLeader(r.jabatan)" class="chip">LEADER</span>
              </td>
              <td>{{ r.unit || "-" }}</td>
              <td class="c">{{ fmt(r.masuk) }}</td>
              <td class="c">{{ fmt(r.potonggaji) }}</td>
              <td class="c">{{ fmt(r.jamlembur, 2) }}</td>
              <td class="r">{{ fmt(r.gajiperhari) }}</td>
              <td class="r">{{ fmt(r.gapok) }}</td>
              <td class="r">{{ fmt(r.lemburperjam) }}</td>
              <td class="r">{{ fmt(r.lembur) }}</td>
              <td class="c editable"><input v-model.number="r.punishment" class="cell-input" type="number" min="0" step="1000" @input="recalc(r)" /></td>
              <td class="c editable"><input v-model.number="r.koreksi" class="cell-input" type="number" step="1000" @input="recalc(r)" /></td>
              <td class="r editable"><input v-model.number="r.kasbon" class="cell-input" type="number" min="0" step="1000" @input="recalc(r)" /></td>
              <td>{{ r.rekening || "-" }}</td>
              <td class="r strong">{{ fmt(r.total) }}</td>
              <td class="c">
                <button class="row-btn" title="Cetak slip gaji" @click="cetakSlip([slipDari(r)])">
                  <MsIcon name="print" :size="14" />
                </button>
              </td>
            </tr>
          </tbody>
          <tfoot v-if="rows.length > 0">
            <tr>
              <td colspan="9" class="r strong frozen frozen-1">TOTAL</td>
              <td class="c strong">{{ fmt(total.masuk) }}</td>
              <td class="c strong">{{ fmt(total.potonggaji) }}</td>
              <td class="c strong">{{ fmt(total.jamlembur, 1) }}</td>
              <td></td>
              <td class="r strong">{{ fmt(total.gapok) }}</td>
              <td></td>
              <td class="r strong">{{ fmt(total.lembur) }}</td>
              <td class="c strong">{{ fmt(total.punishment) }}</td>
              <td class="c strong">{{ fmt(total.koreksi) }}</td>
              <td class="r strong">{{ fmt(total.kasbon) }}</td>
              <td></td>
              <td class="r strong">{{ fmt(total.total) }}</td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div class="table-note">
        <MsIcon name="info" :size="13" />
        Klik judul kolom untuk mengurutkan (klik sekali naik, klik dua kali turun, klik ketiga
        membatalkan) dan ikon filter di tiap judul kolom untuk menyaring nilai tertentu.
        Kolom Masuk, Potong Gaji, Jam Lembur dan Rekening terkunci (otomatis dari absensi);
        kolom <b>Punishment</b>, <b>Koreksi Bln Lalu</b> dan <b>Kasbon</b> bisa diedit.
        Nilai <b>Lembur</b> = Jam Lembur x Lembur/Jam, dan <b>Total</b> = Gaji Pokok + Lembur
        (untuk jabatan LEADER) atau Gaji/Hari x Masuk + Lembur - Punishment + Koreksi Bln Lalu,
        lalu dikurangi <b>Potongan Kasbon</b>. Menyimpan akan menghapus data periode ini lalu
        menyimpan ulang.
      </div>
    </div>

    <CetakSlipGajiResto ref="slipRef" :rows="slipRows" :periode="filters.periode" :tahun="filters.tahun" />

    <!-- Konfirmasi simpan -->
    <v-dialog v-model="simpanDialog" max-width="440" persistent>
      <v-card rounded="false">
        <v-card-item class="py-3">
          <div class="d-flex align-center">
            <span class="material-symbols-outlined" style="color: #d97706; margin-right: 8px">warning</span>
            <v-card-title class="text-body-1 font-weight-bold pa-0">Simpan Data Gaji Resto</v-card-title>
          </div>
        </v-card-item>
        <v-card-text class="text-body-2">
          <div class="mb-2">
            Periode <b>{{ periodeLabel }}</b> dengan <b>{{ rows.length }}</b> karyawan.
          </div>
          <div v-if="konfirmasiJumlah > 0" class="warn-box">
            Sudah ada <b>{{ konfirmasiJumlah }}</b> data tersimpan pada periode ini. Data lama
            akan dihapus lalu diganti dengan data di atas.
          </div>
          <div v-else>Belum ada data tersimpan pada periode ini.</div>
        </v-card-text>
        <v-card-actions class="pa-4 pt-2">
          <v-spacer />
          <v-btn variant="text" color="grey-darken-2" @click="simpanDialog = false">Batal</v-btn>
          <v-btn color="primary" variant="flat" @click="simpanOke = true; simpan()">Simpan</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Kirim slip gaji via email -->
    <v-dialog v-model="emailDialog" max-width="640" persistent scrollable>
      <v-card rounded="false">
        <v-card-item class="py-3">
          <div class="d-flex align-center">
            <span class="material-symbols-outlined" style="color: #3b5998; margin-right: 8px">send</span>
            <v-card-title class="text-body-1 font-weight-bold pa-0">Kirim Slip Gaji via Email</v-card-title>
          </div>
        </v-card-item>
        <v-card-text class="text-body-2">
          <div class="mb-3">
            Slip periode <b>{{ periodeLabel }}</b> dikirim ke <b>{{ sortedRows.length }}</b> karyawan
            di grid ({{ emailAdaAlamat }} punya alamat email). Tiap karyawan menerima PDF
            slip gajinya masing-masing sebagai lampiran.
          </div>
          <div class="mb-3">
            <label class="dlg-label">Subjek Email</label>
            <input v-model="emailSubject" type="text" class="dlg-input" :disabled="emailKirim.jalan" />
          </div>
          <div class="mb-1">
            <label class="dlg-label">Pesan / Isi Email</label>
            <textarea v-model="emailMessage" rows="3" class="dlg-input" :disabled="emailKirim.jalan" />
          </div>
          <div v-if="emailKirim.jalan" class="my-3">
            <v-progress-linear
              :model-value="emailKirim.total ? (emailKirim.sudah / emailKirim.total) * 100 : 0"
              color="primary"
              height="8"
            />
            <div class="text-caption mt-1">Mengirim {{ emailKirim.sudah }} dari {{ emailKirim.total }}...</div>
          </div>
          <div v-if="emailHasil.length > 0" class="mt-3">
            <div class="text-subtitle-2 font-weight-bold mb-1">Hasil Pengiriman:</div>
            <div class="hasil-scroll">
              <table class="hasil-tabel">
                <thead>
                  <tr><th>NIK</th><th>Nama</th><th>Email</th><th>Status</th></tr>
                </thead>
                <tbody>
                  <tr v-for="h in emailHasil" :key="h.nik">
                    <td>{{ h.nik }}</td>
                    <td>{{ h.nama }}</td>
                    <td>{{ h.email }}</td>
                    <td class="strong" :class="h.status === 'Berhasil' ? 'ok' : 'gagal'">{{ h.status }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </v-card-text>
        <v-card-actions class="pa-4 pt-2">
          <v-btn variant="text" color="primary" :disabled="emailKirim.jalan || tesSmtpJalan" @click="tesKoneksiSmtp">
            {{ tesSmtpJalan ? "Mengetes..." : "Tes Koneksi" }}
          </v-btn>
          <v-spacer />
          <v-btn variant="text" color="grey-darken-2" :disabled="emailKirim.jalan" @click="emailDialog = false">
            {{ emailHasil.length > 0 && !emailKirim.jalan ? "Tutup" : "Batal" }}
          </v-btn>
          <v-btn color="primary" variant="flat" :disabled="emailKirim.jalan" @click="kirimEmailSemua">
            {{ emailKirim.jalan ? `Mengirim ${emailKirim.sudah}/${emailKirim.total}...` : "Kirim" }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script lang="ts">
export default {
  name: "GajiRestoView",
};
</script>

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
.page-sub {
  font-size: 11px;
  color: #6b7a90;
}
.head-actions {
  display: flex;
  gap: 7px;
  align-items: center;
  flex-wrap: wrap;
}
.period-inline {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  height: 32px;
  border: 1px solid var(--ds-border, #b0b8c4);
  background: #fff;
}
.period-inline label {
  font-size: 10px;
  font-weight: 800;
  color: #55637a;
  text-transform: uppercase;
  letter-spacing: 0.03em;
}
.period-inline input,
.period-inline select {
  border: none;
  outline: none;
  font-size: 12px;
  font-family: "Plus Jakarta Sans", sans-serif;
  color: var(--ds-on-surface, #1b2d4a);
  background: transparent;
}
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
.toolbar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.toolbar-left b {
  font-weight: 800;
}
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
  width: 200px;
}
.search-box input::placeholder {
  color: rgba(255, 255, 255, 0.6);
}
.search-clear {
  display: flex;
  align-items: center;
  border: none;
  background: transparent;
  color: rgba(255, 255, 255, 0.75);
  cursor: pointer;
  padding: 2px;
}
.search-clear:hover {
  color: #fff;
}
.filter-hint {
  font-size: 10.5px;
  color: #8a94a3;
}
.toolbar-right {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.badge {
  padding: 2px 8px;
  font-size: 10.5px;
  font-weight: 800;
  border: 1px solid rgba(255, 255, 255, 0.35);
  color: #fff;
}
.badge.muted {
  background: rgba(255, 255, 255, 0.12);
}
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
.btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.22);
}
.btn.primary {
  background: #ffd479;
  border-color: #f0c26a;
  color: #33415c;
}
.btn.primary:hover:not(:disabled) {
  background: #ffdf9a;
}
.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.summary-strip {
  display: flex;
  gap: 8px;
  margin-bottom: 10px;
  flex-wrap: wrap;
}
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
.sum-item b {
  font-size: 13px;
  color: var(--ds-on-surface, #1b2d4a);
}
.sum-icon {
  display: flex;
  align-items: center;
  color: #fff;
  border-radius: 3px;
  padding: 3px;
}
.sum-icon.total { background: #5b6472; }
.sum-icon.masuk { background: #2f9e44; }
.sum-icon.potong { background: #d63031; }
.sum-icon.lembur { background: #e8871e; }
.table-card {
  border: 1px solid var(--ds-border, #b0b8c4);
  background: #fff;
}
.table-scroll {
  overflow: auto;
  max-height: 58vh;
}
.data-table {
  width: max-content;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: 11px;
}
.data-table th,
.data-table td {
  box-sizing: border-box;
}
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
.data-table th.sortable {
  cursor: pointer;
  user-select: none;
}
.data-table th.sortable:hover {
  background: #2e4468;
}
.data-table th.sorted {
  background: #31496f;
}
.th-sort {
  vertical-align: middle;
  margin-left: 4px;
  opacity: 0.55;
}
th.sorted .th-sort {
  opacity: 1;
}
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
.th-filter:hover {
  background: rgba(255, 255, 255, 0.15);
  color: #fff;
}
.th-filter.active {
  color: #ffd28a;
}
.th-filter .filter-dot {
  position: absolute;
  top: 1px;
  right: 1px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #e8871e;
}
.data-table td {
  padding: 3px 6px;
  border: 1px solid #d7dde5;
  color: var(--ds-on-surface, #1b2d4a);
  white-space: nowrap;
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.data-table tbody tr:nth-child(even) {
  background: #f4f6fa;
}
.data-table tbody tr:hover {
  background: #e9eef7;
}
.data-table tbody tr.row-highlight {
  background: #fef08a !important;
}
.data-table tbody tr.row-highlight td {
  background: #fef08a !important;
}
.data-table tbody tr.row-highlight td.frozen {
  background: #fef08a !important;
}
.data-table tfoot td {
  position: sticky;
  bottom: 0;
  background: #eef2f9;
  font-weight: 700;
}
.data-table th.frozen {
  z-index: 3;
  box-shadow: inset -1px 0 0 #1b2d4a;
}
.data-table td.frozen {
  position: sticky;
  z-index: 1;
  background-color: #fff;
  box-shadow: inset -1px 0 0 #d7dde5;
}
.data-table tbody tr:nth-child(even) td.frozen {
  background-color: #f4f6fa;
}
.data-table tbody tr:hover td.frozen {
  background-color: #e9eef7;
}
.data-table tfoot td.frozen {
  z-index: 4;
  background-color: #eef2f9;
}
.data-table .frozen-1 { left: 0; }
.data-table .frozen-2 { left: 34px; }
.data-table .frozen-3 { left: 134px; }
.c { text-align: center; }
.r { text-align: right; }
.strong { font-weight: 800; }
.cell-danger { background: #fee2e2 !important; color: #b91c1c !important; font-weight: 700; }
.row-empty {
  text-align: center;
  color: #8a94a3;
  padding: 24px !important;
}
.data-table td.editable,
.data-table td:has(.cell-input) {
  background-color: #fff7cc;
}
.cell-input {
  width: 100%;
  height: 24px;
  padding: 0 4px;
  border: 1px solid transparent;
  background: #fff7cc;
  font-family: "Plus Jakarta Sans", sans-serif;
  font-size: 11px;
  color: var(--ds-on-surface, #1b2d4a);
  text-align: right;
  outline: none;
}
.cell-input.text {
  text-align: left;
}
.cell-input:hover {
  border-color: #b9c3d2;
  background: #fff1a8;
}
.cell-input:focus {
  border-color: var(--ds-primary, #3b5998);
  background: #fff1a8;
}
.chip {
  display: inline-block;
  margin-left: 4px;
  padding: 1px 5px;
  font-size: 9px;
  font-weight: 800;
  background: #fdecc8;
  color: #ae5f0e;
}
.row-btn {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--ds-border, #b0b8c4);
  background: #fff;
  color: var(--ds-primary, #3b5998);
  cursor: pointer;
}
.row-btn:hover {
  background: #e9eef7;
}
.table-note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 7px 10px;
  font-size: 10.5px;
  color: #6b7a90;
  border-top: 1px solid var(--ds-border, #b0b8c4);
  background: #f7f9fc;
}
.warn-box {
  padding: 8px 10px;
  background: #fef7e8;
  border: 1px solid #f0d29b;
  color: #92400e;
  font-size: 11.5px;
}
.dlg-label {
  display: block;
  font-size: 11px;
  font-weight: 800;
  color: #55637a;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  margin-bottom: 4px;
}
.dlg-input {
  width: 100%;
  border: 1px solid var(--ds-border, #b0b8c4);
  padding: 7px 9px;
  font-size: 12.5px;
  font-family: "Plus Jakarta Sans", sans-serif;
  color: var(--ds-on-surface, #1b2d4a);
  background: #fff;
  outline: none;
}
.dlg-input:focus {
  border-color: var(--ds-primary, #3b5998);
}
.dlg-input:disabled {
  background: #f1f3f7;
}
.hasil-scroll {
  max-height: 240px;
  overflow-y: auto;
  border: 1px solid #d7dde5;
}
.hasil-tabel {
  width: 100%;
  border-collapse: collapse;
  font-size: 11px;
}
.hasil-tabel th {
  position: sticky;
  top: 0;
  background: #eef2f9;
  padding: 5px 8px;
  text-align: left;
  border-bottom: 1px solid #d7dde5;
  z-index: 1;
}
.hasil-tabel td {
  padding: 4px 8px;
  border-bottom: 1px solid #eef1f5;
}
.hasil-tabel .ok { color: #1e7b30; }
.hasil-tabel .gagal { color: #c02828; }
</style>
