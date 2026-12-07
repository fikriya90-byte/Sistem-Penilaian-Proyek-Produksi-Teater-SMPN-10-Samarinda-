// Pure JS Export Utilities (CSV with UTF-8 BOM, Excel SpreadsheetML .xls, Print HTML templates, WhatsApp deep-links)

export function buildWhatsAppUrl(phone: string | undefined, message: string): string {
  const clean = (phone || '').replace(/[^0-9]/g, '');
  let normalized = clean;
  if (normalized.startsWith('0')) {
    normalized = '62' + normalized.slice(1);
  } else if (normalized && !normalized.startsWith('62')) {
    normalized = '62' + normalized;
  }
  const encoded = encodeURIComponent(message);
  return normalized ? `https://wa.me/${normalized}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function openExternalLinkSafely(url: string): void {
  try {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } catch {
    // Fallback link remains visible in UI
  }
}

export function buildTeacherComplaintWaUrl(params: {
  teacherWhatsapp?: string;
  teacherName?: string;
  className: string;
  troupeName?: string;
  reporterName: string;
  isAnonymous: boolean;
  subject: string;
  message: string;
}): string {
  const greetingName = params.teacherName ? `Bapak/Ibu ${params.teacherName}` : 'Bapak/Ibu Guru Pengampu';
  const reporter = params.isAnonymous ? 'Anonim (Disembunyikan)' : params.reporterName;
  const classLabel = params.troupeName
    ? `${params.className} · ${params.troupeName}`
    : params.className;

  const text = [
    `Halo ${greetingName}, saya menyampaikan aduan/aspirasi produksi teater:`,
    `Kelas: ${classLabel}`,
    `Pelapor: ${reporter}`,
    `Subjek: ${params.subject}`,
    `Pesan: ${params.message}`,
  ].join('\n');

  return buildWhatsAppUrl(params.teacherWhatsapp, text);
}

export function exportToCSV(filename: string, headers: string[], rows: (string | number)[][]) {
  const escape = (val: string | number) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, filename.endsWith('.csv') ? filename : `${filename}.csv`);
}

export interface SheetData {
  name: string;
  headers: string[];
  rows: (string | number)[][];
}

export function exportToExcelXML(filename: string, sheets: SheetData[]) {
  const escapeXml = (s: string | number) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const worksheets = sheets
    .map((sheet) => {
      const safeName = escapeXml(sheet.name.slice(0, 31));
      const headerCells = sheet.headers
        .map((h) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`)
        .join('');
      const bodyRows = sheet.rows
        .map((row) => {
          const cells = row
            .map((cell) => {
              const isNum = typeof cell === 'number' && !isNaN(cell);
              return `<Cell><Data ss:Type="${isNum ? 'Number' : 'String'}">${escapeXml(cell)}</Data></Cell>`;
            })
            .join('');
          return `<Row>${cells}</Row>`;
        })
        .join('');

      return `<Worksheet ss:Name="${safeName}"><Table><Row>${headerCells}</Row>${bodyRows}</Table></Worksheet>`;
    })
    .join('');

  const xml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Header">
   <Font ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#0F172A" ss:Pattern="Solid"/>
  </Style>
 </Styles>
 ${worksheets}
</Workbook>`;

  const blob = new Blob([xml], { type: 'application/vnd.ms-excel' });
  triggerDownload(blob, filename.endsWith('.xls') ? filename : `${filename}.xls`);
}

export function exportJSON(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  triggerDownload(blob, filename.endsWith('.json') ? filename : `${filename}.json`);
}

export function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function compressImageFile(file: File, maxBytes = 280000): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let { width, height } = img;
        const maxDim = 1080;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas context unavailable'));
        ctx.drawImage(img, 0, 0, width, height);

        let scale = 1;
        let quality = 0.78;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > maxBytes && (quality > 0.35 || scale > 0.4)) {
          if (quality > 0.35) {
            quality = Math.max(0.35, quality - 0.12);
          } else {
            scale *= 0.75;
            const nextW = Math.max(160, Math.round(width * scale));
            const nextH = Math.max(160, Math.round(height * scale));
            canvas.width = nextW;
            canvas.height = nextH;
            ctx.drawImage(img, 0, 0, nextW, nextH);
            quality = 0.65;
          }
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(dataUrl);
      };
      img.onerror = () => reject(new Error('Gagal membaca gambar.'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Gagal membaca file.'));
    reader.readAsDataURL(file);
  });
}
