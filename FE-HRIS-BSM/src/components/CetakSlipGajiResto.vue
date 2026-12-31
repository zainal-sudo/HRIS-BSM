<script setup lang="ts">
/**
 * Cetak slip gaji resto (Wedangan Roso Tresno) — layout box seperti slip roti,
 * ditambah rincian potongan kasbon.
 */

export interface SlipGajiItem {
  nik: string;
  nama: string;
  jabatan: string;
  unit?: string;
  hari?: number;
  masuk: number;
  potonggaji: number;
  jamlembur: number;
  gajiperhari: number;
  gapok: number;
  lemburperjam: number;
  lembur: number;
  punishment: number;
  koreksi?: number;
  kasbon?: number;
  rekening?: string;
  total: number;
}

import { jsPDF } from "jspdf";

const props = defineProps<{
  rows: SlipGajiItem[];
  periode: number;
  tahun: number;
}>();

const BULAN = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

const fmt = (n: number | string | null | undefined, dec = 0): string => {
  const v = Number(n);
  if (isNaN(v)) return "0";
  return v.toLocaleString("id-ID", { minimumFractionDigits: dec, maximumFractionDigits: dec });
};

const SATUAN = ["", "Satu", "Dua", "Tiga", "Empat", "Lima", "Enam", "Tujuh", "Delapan", "Sembilan", "Sepuluh", "Sebelas"];
const gabung = (x: string, y: string): string => (y ? `${x} ${y}` : x);
function sebut(v: number): string {
  if (v < 12) return SATUAN[v];
  if (v < 20) return sebut(v - 10) + " Belas";
  if (v < 100) return gabung(sebut(Math.floor(v / 10)) + " Puluh", sebut(v % 10));
  if (v < 200) return gabung("Seratus", sebut(v - 100));
  if (v < 1000) return gabung(sebut(Math.floor(v / 100)) + " Ratus", sebut(v % 100));
  if (v < 2000) return gabung("Seribu", sebut(v - 1000));
  if (v < 1000000) return gabung(sebut(Math.floor(v / 1000)) + " Ribu", sebut(v % 1000));
  if (v < 1000000000) return gabung(sebut(Math.floor(v / 1000000)) + " Juta", sebut(v % 1000000));
  if (v < 1000000000000) return gabung(sebut(Math.floor(v / 1000000000)) + " Miliar", sebut(v % 1000000000));
  return gabung(sebut(Math.floor(v / 1000000000000)) + " Triliun", sebut(v % 1000000000000));
}
function terbilang(n: number | string | null | undefined): string {
  const s = sebut(Math.floor(Math.abs(Number(n) || 0)));
  return s === "" ? "Nol" : s;
}

const esc = (s: unknown): string =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const rowHtml = (r: SlipGajiItem): string => {
  const namaBulan = BULAN[props.periode - 1] || String(props.periode);
  const gapok = Number(r.gapok) || 0;
  const gajiPerJam = gapok / 208;
  const nilaiLembur = Number(r.lembur) || 0;
  const total = Number(r.total) || 0;
  const d = new Date();
  const tgl = `${d.getDate()} ${BULAN[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`;

  const baris = (k: string, v: string, cls = "") =>
    `<div class="box-row"><span class="k">${k}</span><span class="c">:</span><span class="v ${cls}">${v}</span></div>`;

  return `
    <div class="slip">
      <div class="logo">
        <div class="logo-txt">Wedangan Roso Tresno<span>RESTO &amp; CAFE</span></div>
      </div>
      <div class="ttl">SLIP GAJI</div>

      <div class="box">
        ${baris("BULAN", esc(namaBulan))}
        ${baris("TAHUN", esc(props.tahun))}
        ${baris("NAMA", esc(r.nama))}
        ${baris("JABATAN", esc(r.jabatan))}
      </div>

      <div class="box">
        ${baris("JUMLAH HARI / BULAN", fmt(r.hari))}
        ${baris("TOTAL HARI MASUK", fmt(r.masuk))}
        ${baris("GAJI KARYAWAN / BULAN", fmt(gapok))}
        ${baris("GAJI PER HARI", fmt(r.gajiperhari))}
        ${baris("JUMLAH JAM LEMBUR", fmt(r.jamlembur, 2))}
        ${baris("GAJI / JAM", fmt(gajiPerJam, 2))}
        ${baris("LEMBUR / JAM", fmt(r.lemburperjam, 2))}
        ${baris("NOMINAL LEMBUR", fmt(nilaiLembur))}
        ${baris("PUNISHMENT", fmt(r.punishment))}
        ${baris("KOREKSI GAJI BLN LALU", fmt(r.koreksi || 0))}
        ${baris("POTONGAN KASBON", fmt(r.kasbon || 0))}
      </div>

      <div class="box total">
        ${baris("TOTAL GAJI", fmt(total), "t")}
      </div>

      <div class="box">
        ${baris("TERBILANG", esc(terbilang(total)) + " Rupiah", "tb")}
      </div>

      <div class="ttd">
        <div>Surakarta, ${tgl}</div>
        <div class="nama">${esc(r.nama)}</div>
      </div>
    </div>`;
};

const generateHtml = (list: SlipGajiItem[], autoPrint = true): string =>
  `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Slip Gaji</title><style>
      @page { size: A4 portrait; margin: 12mm 14mm; }
      * { box-sizing: border-box; }
      body { font-family: Arial, Helvetica, sans-serif; font-size: 11pt; color: #000; margin: 0; }
      .slip { width: 118mm; margin: 0 auto; page-break-after: always; }
      .slip:last-child { page-break-after: auto; }
      .logo { text-align: center; margin-bottom: 2mm; }
      .logo-txt { font-size: 20pt; font-weight: 900; color: #7b4a12; line-height: 1; }
      .logo-txt span { display: block; font-size: 9pt; font-weight: 700; letter-spacing: 3px; color: #000; margin-top: 1mm; }
      .ttl { text-align: center; font-size: 14pt; font-weight: 700; text-decoration: underline; margin: 2mm 0 4mm; }
      .box { border: 1.2pt solid #000; margin-bottom: 4mm; }
      .box-row { display: flex; padding: 1.2mm 3mm; }
      .box-row .k { width: 52mm; flex: none; }
      .box-row .c { width: 5mm; flex: none; }
      .box-row .v { flex: 1; }
      .box.total .v.t { font-weight: 700; font-size: 12.5pt; }
      .box-row .v.tb { font-style: italic; }
      .ttd { width: 62mm; margin: 8mm 0 0 auto; text-align: center; font-size: 10.5pt; }
      .ttd .nama { margin-top: 16mm; font-weight: 700; text-decoration: underline; }
    </style></head><body>
      ${list.map(rowHtml).join("\n")}
      ${autoPrint ? `<${"script"}>
        window.onload = function () { setTimeout(function () { window.print() }, 250) }
      <${"/script"}>` : ""}
    </body></html>`;

function print(list?: SlipGajiItem[]) {
  const target = (list && list.length ? list : props.rows) || [];
  if (target.length === 0) return false;
  const win = window.open("", "_blank", "width=900,height=700");
  if (!win) return false;
  win.document.write(generateHtml(target));
  win.document.close();
  return true;
}

/** Nama file PDF per karyawan: NIK_MMYYYY.pdf */
function pdfName(r: SlipGajiItem): string {
  const nik = String(r.nik || "nonik").trim().replace(/[\\/:*?"<>|]/g, "");
  return `${nik}_${String(props.periode).padStart(2, "0")}${props.tahun}.pdf`;
}

async function renderPdfBlob(r: SlipGajiItem): Promise<{ blob: Blob; filename: string }> {
  const namaBulan = BULAN[props.periode - 1] || String(props.periode);
  const gapok = Number(r.gapok) || 0;
  const gajiPerJam = gapok / 208;
  const nilaiLembur = Number(r.lembur) || 0;
  const total = Number(r.total) || 0;
  const d = new Date();
  const tgl = `${d.getDate()} ${BULAN[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`;

  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const X = 15;
  const W = 180;
  const kX = X + 3;
  const cX = X + 55;
  const vX = X + 63;
  const vLebar = X + W - 3 - vX;
  let y = 14;

  // Logo teks
  pdf.setFont("helvetica", "bold");
  pdf.setTextColor(123, 74, 18);
  pdf.setFontSize(20);
  pdf.text("Wedangan Roso Tresno", 105, y + 6, { align: "center" });
  pdf.setTextColor(0, 0, 0);
  pdf.setFontSize(9);
  pdf.text("R E S T O   &   C A F E", 105, y + 11.5, { align: "center" });
  y += 17;

  // Judul
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(14);
  pdf.text("SLIP GAJI", 105, y + 6, { align: "center" });
  const jw = pdf.getTextWidth("SLIP GAJI");
  pdf.line(105 - jw / 2, y + 7.5, 105 + jw / 2, y + 7.5);
  y += 12;

  const baris = (
    k: string,
    v: string,
    opt?: { bold?: boolean; italic?: boolean; size?: number; h?: number }
  ) => {
    const h = opt?.h ?? 6.2;
    pdf.setFont("helvetica", opt?.bold ? "bold" : opt?.italic ? "italic" : "normal");
    pdf.setFontSize(opt?.size ?? 11);
    pdf.setTextColor(0, 0, 0);
    pdf.text(k, kX, y + 4.2);
    pdf.text(":", cX, y + 4.2);
    pdf.text(v, vX, y + 4.2);
    y += h;
  };

  const kotak = (isi: () => void) => {
    const y0 = y;
    isi();
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.4);
    pdf.rect(X, y0, W, y - y0);
    y += 4;
  };

  kotak(() => {
    baris("BULAN", namaBulan);
    baris("TAHUN", String(props.tahun));
    baris("NAMA", String(r.nama || ""));
    baris("JABATAN", String(r.jabatan || ""));
  });

  kotak(() => {
    baris("JUMLAH HARI / BULAN", fmt(r.hari));
    baris("TOTAL HARI MASUK", fmt(r.masuk));
    baris("GAJI KARYAWAN / BULAN", fmt(gapok));
    baris("GAJI PER HARI", fmt(r.gajiperhari));
    baris("JUMLAH JAM LEMBUR", fmt(r.jamlembur, 2));
    baris("GAJI / JAM", fmt(gajiPerJam, 2));
    baris("LEMBUR / JAM", fmt(r.lemburperjam, 2));
    baris("NOMINAL LEMBUR", fmt(nilaiLembur));
    baris("PUNISHMENT", fmt(r.punishment));
    baris("KOREKSI GAJI BLN LALU", fmt(r.koreksi || 0));
    baris("POTONGAN KASBON", fmt(r.kasbon || 0));
  });

  kotak(() => {
    baris("TOTAL GAJI", fmt(total), { bold: true, size: 12.5, h: 7.5 });
  });

  kotak(() => {
    const kata = pdf.splitTextToSize(`${terbilang(total)} Rupiah`, vLebar);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(11);
    pdf.setTextColor(0, 0, 0);
    pdf.text("TERBILANG", kX, y + 4.2);
    pdf.text(":", cX, y + 4.2);
    pdf.setFont("helvetica", "italic");
    pdf.text(kata, vX, y + 4.2);
    y += Math.max(6.2, kata.length * 5 + 1.2);
  });

  // Tanda tangan (rata kanan)
  y += 4;
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(10.5);
  pdf.text(`Surakarta, ${tgl}`, 195, y, { align: "right" });
  y += 16;
  pdf.setFont("helvetica", "bold");
  pdf.text(String(r.nama || ""), 195, y, { align: "right" });
  const nw = pdf.getTextWidth(String(r.nama || ""));
  pdf.line(195 - nw, y + 1.5, 195, y + 1.5);

  return { blob: pdf.output("blob"), filename: pdfName(r) };
}

async function exportPdfFile(r: SlipGajiItem): Promise<string> {
  const { blob, filename } = await renderPdfBlob(r);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return filename;
}

defineExpose({ print, exportPdfFile, renderPdfBlob, pdfName });
</script>

<template></template>
