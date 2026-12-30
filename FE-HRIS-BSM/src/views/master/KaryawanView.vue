<script setup lang="ts">
import { reactive } from "vue";
import BaseBrowse from "@/components/BaseBrowse.vue";

const initialFilters = reactive({
  Status: ["Aktif"]
});
</script>

<template>
  <BaseBrowse
    module-title="Data Karyawan"
    module-subtitle="Master data karyawan"
    endpoint="/karyawan"
    :initial-filter-sets="initialFilters"
    :toolbar-filters="[
      {
        key: 'Status',
        label: 'Status',
        options: [
          { label: 'Semua', value: '' },
          { label: 'Aktif', value: 'Aktif' },
          { label: 'Tidak Aktif', value: 'Tidak Aktif' }
        ]
      }
    ]"
    :columns="[
      { key: 'nik', label: 'NIK' },
      { key: 'NIK_KTP', label: 'NIK KTP' },
      { key: 'NoBpjsKesehatan', label: 'No BPJS Kesehatan' },
      { key: 'NoBpjsNaker', label: 'No BPJS Naker' },
      { key: 'Nama', label: 'Nama' },
      { key: 'StatusPerkawinan', label: 'Status Nikah' },
      { key: 'JumlahAnak', label: 'Jml Anak' },
      { key: 'Email', label: 'Email' },
      { key: 'Telp', label: 'No Telepon' },
      { key: 'NoRekening', label: 'No Rekening' },
      { key: 'Jabatan', label: 'Jabatan' },
      { key: 'Departmen', label: 'Departemen' },
      { key: 'Unit', label: 'Unit' },
      { key: 'Masuk', label: 'Tgl Masuk', type: 'date' },
      { key: 'MasaKerja', label: 'Masa Kerja', sortable: false, filterable: false },
      { key: 'TglAkhirKontrak', label: 'Tgl Akhir Kontrak', type: 'date' },
      { key: 'StatusKaryawan', label: 'Status Karyawan' },
      { key: 'Status', label: 'Status Aktif' },
    ]"
    :per-page="15"
    search-placeholder="Cari nama, NIK, jabatan, departemen..."
    primary-key="nik"
    add-label="Tambah Karyawan"
    add-form-path="/master/karyawan/form"
    edit-form-path="/master/karyawan/form"
  />
</template>