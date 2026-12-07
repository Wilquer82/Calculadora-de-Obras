import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

const PAGE_MARGIN = 14;
const FOOTER_SPACE = 20;

function displayText(value, fallback = 'Não informado') {
  const text = String(value ?? '').trim();
  return text || fallback;
}

function statusLabel(status) {
  const labels = {
    rascunho: 'Rascunho',
    enviado: 'Enviado',
    aprovado: 'Aprovado',
    concluido: 'Concluído',
  };
  return labels[status] || displayText(status);
}

function addSectionTitle(doc, text, y) {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(110, 104, 96);
  doc.text(text.toLocaleUpperCase('pt-BR'), PAGE_MARGIN, y);
  return y + 5;
}

function addFooter(doc) {
  const pageCount = doc.internal.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    const pageHeight = doc.internal.pageSize.getHeight();
    doc.setDrawColor(224, 220, 214);
    doc.line(PAGE_MARGIN, pageHeight - 14, 210 - PAGE_MARGIN, pageHeight - 14);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120, 114, 106);
    doc.text('Calculadora de Obra', PAGE_MARGIN, pageHeight - 8);
    doc.text(`Página ${page} de ${pageCount}`, 210 - PAGE_MARGIN, pageHeight - 8, {
      align: 'right',
    });
  }
}

function addLogo(doc, logoDataUrl) {
  if (!logoDataUrl) return 0;
  const format = logoDataUrl.startsWith('data:image/png')
    ? 'PNG'
    : logoDataUrl.startsWith('data:image/jpeg')
      ? 'JPEG'
      : '';
  if (!format) return 0;

  try {
    const image = doc.getImageProperties(logoDataUrl);
    const scale = Math.min(30 / image.width, 24 / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    doc.addImage(logoDataUrl, format, PAGE_MARGIN, 15, width, height);
    return 36;
  } catch (error) {
    console.warn('Não foi possível incluir a logo no PDF.', error);
    return 0;
  }
}

export function generateBudgetPdf({
  budget,
  items,
  total,
  itemsTotal,
  laborTotal,
  showClientMode,
  logoDataUrl,
  proName,
  proWhatsapp,
  proEmail,
}) {
  const doc = new jsPDF({ format: 'a4', unit: 'mm' });
  const logoSpace = addLogo(doc, logoDataUrl);
  const professionalX = PAGE_MARGIN + logoSpace;
  const professionalWidth = 210 - PAGE_MARGIN - professionalX;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(38, 35, 31);
  doc.text(displayText(proName, 'Profissional'), professionalX, 20, {
    maxWidth: professionalWidth,
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 94, 86);
  const contactLines = [
    proWhatsapp ? `WhatsApp: ${proWhatsapp}` : '',
    proEmail ? `E-mail: ${proEmail}` : '',
  ].filter(Boolean);
  if (contactLines.length) {
    doc.text(contactLines, professionalX, 27, { maxWidth: professionalWidth });
  }

  doc.setDrawColor(232, 112, 31);
  doc.setLineWidth(0.8);
  doc.line(PAGE_MARGIN, 44, 210 - PAGE_MARGIN, 44);

  let y = 54;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(38, 35, 31);
  const titleLines = doc.splitTextToSize(displayText(budget.title, 'Orçamento'), 210 - PAGE_MARGIN * 2);
  doc.text(titleLines, PAGE_MARGIN, y);
  y += titleLines.length * 7 + 4;

  y = addSectionTitle(doc, 'Dados do cliente e da obra', y);
  const obra = budget.obra || {};
  const clientRows = [
    `Cliente: ${displayText(budget.clientName || obra.clientName)}`,
    `WhatsApp: ${displayText(budget.clientPhone || obra.clientPhone)}`,
    `Endereço: ${displayText(obra.clientAddress)}`,
  ];
  const workRows = [
    `Obra: ${displayText(obra.name, budget.etapa || 'Não vinculada')}`,
    `Endereço: ${displayText(obra.address)}`,
    budget.kind === 'parte' ? `Etapa: ${displayText(budget.etapa)}` : '',
  ];

  autoTable(doc, {
    startY: y,
    body: [
      [
        { content: 'CLIENTE', styles: { fontStyle: 'bold', textColor: [232, 112, 31] } },
        { content: 'OBRA', styles: { fontStyle: 'bold', textColor: [232, 112, 31] } },
      ],
      ...Array.from({ length: Math.max(clientRows.length, workRows.length) }, (_, index) => [
        clientRows[index] || '',
        workRows[index] || '',
      ]),
    ],
    theme: 'plain',
    styles: {
      font: 'helvetica',
      fontSize: 9,
      cellPadding: { top: 1.5, right: 2, bottom: 1.5, left: 2 },
      textColor: [55, 51, 46],
      overflow: 'linebreak',
    },
    columnStyles: {
      0: { cellWidth: 91 },
      1: { cellWidth: 91 },
    },
    margin: { left: PAGE_MARGIN, right: PAGE_MARGIN },
  });
  y = doc.lastAutoTable.finalY + 7;

  y = addSectionTitle(doc, 'Itens do orçamento', y);
  const columns = showClientMode
    ? ['Item', 'Qtd.', 'Unidade']
    : ['Item', 'Qtd.', 'Unidade', 'Preço unit.', 'Subtotal'];
  const rows = items.length
    ? items.map((item) => {
        const row = [
          displayText(item.label, 'Item'),
          new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 }).format(Number(item.qty) || 0),
          displayText(item.unit, '-'),
        ];
        if (!showClientMode) row.push(displayText(item.unitPrice), displayText(item.total));
        return row;
      })
    : [[showClientMode ? 'Nenhum item' : 'Nenhum item', '', '', ...(!showClientMode ? ['', ''] : [])]];

  autoTable(doc, {
    startY: y,
    head: [columns],
    body: rows,
    theme: 'grid',
    headStyles: {
      fillColor: [42, 39, 35],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: { fillColor: [249, 247, 244] },
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: 2.5,
      textColor: [55, 51, 46],
      overflow: 'linebreak',
    },
    columnStyles: showClientMode
      ? { 0: { cellWidth: 120 }, 1: { cellWidth: 25, halign: 'right' }, 2: { cellWidth: 37 } }
      : {
          0: { cellWidth: 70 },
          1: { cellWidth: 19, halign: 'right' },
          2: { cellWidth: 21 },
          3: { cellWidth: 34, halign: 'right' },
          4: { cellWidth: 38, halign: 'right' },
        },
    margin: { left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: FOOTER_SPACE },
  });
  y = doc.lastAutoTable.finalY + 7;

  if (!showClientMode) {
    if (y + 22 > doc.internal.pageSize.getHeight() - FOOTER_SPACE) {
      doc.addPage();
      y = PAGE_MARGIN;
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(75, 69, 62);
    doc.text(`Materiais (itens): ${itemsTotal}`, 210 - PAGE_MARGIN, y, { align: 'right' });
    y += 6;
    doc.text(`Mão de obra: ${laborTotal}`, 210 - PAGE_MARGIN, y, { align: 'right' });
    y += 8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(232, 112, 31);
    doc.text(`Total: ${total}`, 210 - PAGE_MARGIN, y, { align: 'right' });
    y += 12;
  }

  if (y + 34 > doc.internal.pageSize.getHeight() - FOOTER_SPACE) {
    doc.addPage();
    y = PAGE_MARGIN;
  }
  y = addSectionTitle(doc, 'Prazo e status', y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(55, 51, 46);
  doc.text(`Prazo: ${budget.deadlineDays ? `${budget.deadlineDays} dias` : 'Não informado'}`, PAGE_MARGIN, y);
  doc.text(`Status: ${statusLabel(budget.status)}`, 210 - PAGE_MARGIN, y, { align: 'right' });
  y += 10;

  y = addSectionTitle(doc, 'Observações', y);
  const notes = doc.splitTextToSize(displayText(budget.notes, 'Nenhuma observação.'), 210 - PAGE_MARGIN * 2);
  autoTable(doc, {
    startY: y,
    body: notes.map((line) => [line]),
    theme: 'plain',
    styles: {
      font: 'helvetica',
      fontSize: 9,
      cellPadding: { top: 0.5, right: 2, bottom: 0.5, left: 2 },
      textColor: [55, 51, 46],
    },
    margin: { left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: FOOTER_SPACE },
  });

  addFooter(doc);
  const safeTitle = displayText(budget.title, 'orcamento')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  doc.save(`${safeTitle || 'orcamento'}.pdf`);
}
