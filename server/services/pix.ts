import QRCode from 'qrcode';

function formatEmvField(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function buildPixPayload(params: {
  pixKey: string;
  merchantName: string;
  merchantCity?: string;
  amount?: number;
  txid?: string;
}): string {
  const key = params.pixKey.trim() || 'pix@caixafacil.local';
  const name = (params.merchantName || 'CaixaFacil').normalize('NFD').replace(/[\u0300-\u036f]/g, '').slice(0, 25);
  const city = (params.merchantCity || 'SAO PAULO').normalize('NFD').replace(/[\u0300-\u036f]/g, '').slice(0, 15);
  const txid = (params.txid || 'CAIXAFACIL').replace(/[^a-zA-Z0-9]/g, '').slice(0, 25) || '***';

  const mai = formatEmvField('00', 'br.gov.bcb.pix') + formatEmvField('01', key);
  let payload = '';
  payload += formatEmvField('00', '01');
  payload += formatEmvField('26', mai);
  payload += formatEmvField('52', '0000');
  payload += formatEmvField('53', '986');
  if (params.amount && params.amount > 0) {
    payload += formatEmvField('54', params.amount.toFixed(2));
  }
  payload += formatEmvField('58', 'BR');
  payload += formatEmvField('59', name);
  payload += formatEmvField('60', city);
  payload += formatEmvField('62', formatEmvField('05', txid));
  payload += '6304';
  const crc = crc16Ccitt(payload);
  return payload + crc;
}

export async function generatePixQrDataUrl(params: {
  pixKey: string;
  merchantName: string;
  merchantCity?: string;
  amount?: number;
  txid?: string;
}): Promise<{payload: string; qrDataUrl: string}> {
  const payload = buildPixPayload(params);
  const qrDataUrl = await QRCode.toDataURL(payload, {width: 240, margin: 1});
  return {payload, qrDataUrl};
}
