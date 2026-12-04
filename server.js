const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path');
require('dotenv').config();

const { pool, initDatabase } = require('./src/db');

const app = express();
const PORT = process.env.PORT || 3000;

const PLUMIFY_PRODUCT_HASH = 'huk4la8duy';
const PLUMIFY_API_TOKEN = '0RRWtMOuHsAQlR7S0zEnlGBnLEnr8DgoDJS3GTecxH7nZr2X01kHo6rxrOGa';
const BASE_URL = 'https://advento-dwi4.onrender.com';

app.use(cors({ origin: '*', credentials: true }));
app.use(bodyParser.json({ limit: '10mb' }));
app.use(bodyParser.urlencoded({ extended: true, limit: '10mb' }));

// Serve os arquivos estáticos da raiz (index.html, checkout.html, etc.)
app.use(express.static(__dirname));

initDatabase();

// ============ PIX ============
app.post('/api/create-pix', async (req, res) => {
  const { name, email, phone, document, amount, items, coupon, discount } = req.body;

  if (!name || !email || !phone || !document || !amount) {
    return res.status(400).json({ success: false, message: 'Dados incompletos' });
  }

  const valorCents = Math.round(Number(amount) * 100);
  if (valorCents < 100) {
    return res.status(400).json({ success: false, message: 'Valor mínimo R$ 1,00' });
  }

  const payload = {
    amount: valorCents,
    offer_hash: PLUMIFY_PRODUCT_HASH,
    payment_method: 'pix',
    customer: {
      name, email,
      phone_number: phone.replace(/\D/g, ''),
      document: document.replace(/\D/g, ''),
      street_name: 'Rua Exemplo', number: '100', neighborhood: 'Centro',
      city: 'Fortaleza', state: 'CE', zip_code: '60000000'
    },
    cart: [{
      product_hash: PLUMIFY_PRODUCT_HASH,
      title: 'Advento do Amor',
      price: valorCents, quantity: 1, operation_type: 1, tangible: false
    }],
    expire_in_days: 1,
    transaction_origin: 'api',
    postback_url: `${BASE_URL}/api/webhook/pagamento`
  };

  try {
    const response = await fetch(
      `https://api.plumify.com.br/api/public/v1/transactions?api_token=${PLUMIFY_API_TOKEN}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }
    );
    const data = await response.json();

    if (!data.pix || !data.pix.pix_qr_code) {
      return res.status(400).json({ success: false, message: data.message || 'Erro ao gerar PIX' });
    }

    await pool.query(
      `INSERT INTO orders (transaction_id, name, email, phone, document, amount, status, items, coupon, discount)
       VALUES ($1,$2,$3,$4,$5,$6,'PENDING',$7,$8,$9)
       ON CONFLICT (transaction_id) DO NOTHING`,
      [
        data.hash, name, email,
        phone.replace(/\D/g, ''),
        document.replace(/\D/g, ''),
        (valorCents / 100).toFixed(2),
        JSON.stringify(items || []),
        coupon || null, discount || 0
      ]
    ).catch(e => console.error('Erro INSERT order:', e.message));

    return res.json({
      success: true,
      data: {
        transactionId: data.hash,
        paymentData: {
          copyPaste: data.pix.pix_qr_code,
          qrCodeBase64: data.pix.pix_qr_code_base64 || null
        }
      }
    });
  } catch (error) {
    console.error('Erro create-pix:', error);
    return res.status(500).json({ success: false, message: 'Erro ao gerar pagamento' });
  }
});

// ============ CARTÃO ============
app.post('/api/create-card', async (req, res) => {
  const {
    name, email, phone, document, amount, items, coupon, discount,
    card_number, card_holder, card_exp_month, card_exp_year, card_cvv, installments
  } = req.body;

  if (!name || !email || !phone || !document || !amount) {
    return res.status(400).json({ success: false, message: 'Dados incompletos' });
  }
  if (!card_number || !card_holder || !card_exp_month || !card_exp_year || !card_cvv) {
    return res.status(400).json({ success: false, message: 'Dados do cartão incompletos' });
  }

  const valorCents = Math.round(Number(amount) * 100);
  if (valorCents < 100) {
    return res.status(400).json({ success: false, message: 'Valor mínimo R$ 1,00' });
  }

  const payload = {
    amount: valorCents,
    offer_hash: PLUMIFY_PRODUCT_HASH,
    payment_method: 'credit_card',
    card: {
      number: card_number.replace(/\D/g, ''),
      holder_name: card_holder,
      exp_month: Number(card_exp_month),
      exp_year: Number(card_exp_year),
      cvv: String(card_cvv).replace(/\D/g, '')
    },
    customer: {
      name, email,
      phone_number: phone.replace(/\D/g, ''),
      document: document.replace(/\D/g, ''),
      street_name: 'Rua Exemplo', number: '100', neighborhood: 'Centro',
      city: 'Fortaleza', state: 'CE', zip_code: '60000000'
    },
    cart: [{
      product_hash: PLUMIFY_PRODUCT_HASH,
      title: 'Advento do Amor',
      price: valorCents, quantity: 1, operation_type: 1, tangible: false
    }],
    installments: Number(installments) || 1,
    expire_in_days: 1,
    transaction_origin: 'api',
    postback_url: `${BASE_URL}/api/webhook/pagamento`
  };

  try {
    const response = await fetch(
      `https://api.plumify.com.br/api/public/v1/transactions?api_token=${PLUMIFY_API_TOKEN}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }
    );
    const data = await response.json();

    const status = String(data.status || '').toLowerCase();
    const paid = status === 'paid' || data.paid === true;

    if (!data.hash) {
      return res.status(400).json({ success: false, message: data.message || 'Cartão recusado' });
    }

    await pool.query(
      `INSERT INTO orders (transaction_id, name, email, phone, document, amount, status, items, coupon, discount, paid_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (transaction_id) DO UPDATE SET status = EXCLUDED.status, paid_at = EXCLUDED.paid_at`,
      [
        data.hash, name, email,
        phone.replace(/\D/g, ''),
        document.replace(/\D/g, ''),
        (valorCents / 100).toFixed(2),
        paid ? 'PAID' : 'PENDING',
        JSON.stringify(items || []),
        coupon || null, discount || 0,
        paid ? new Date() : null
      ]
    ).catch(e => console.error('Erro INSERT order card:', e.message));

    if (!paid) {
      return res.status(402).json({
        success: false,
        message: data.message || 'Pagamento recusado pela operadora. Verifique os dados e tente novamente.',
        transactionId: data.hash
      });
    }

    return res.json({
      success: true,
      data: {
        transactionId: data.hash,
        status: 'PAID',
        paymentData: { copyPaste: null, qrCodeBase64: null }
      }
    });
  } catch (error) {
    console.error('Erro create-card:', error);
    return res.status(500).json({ success: false, message: 'Erro ao processar cartão' });
  }
});

// ============ WEBHOOK ============
app.post('/api/webhook/pagamento', async (req, res) => {
  const { hash, status } = req.body;
  if (status === 'paid' && hash) {
    try {
      await pool.query(
        `UPDATE orders SET status = 'PAID', paid_at = NOW() WHERE transaction_id = $1`,
        [hash]
      );
      console.log('Pedido pago:', hash);
    } catch (err) {
      console.error('Erro webhook:', err.message);
    }
  }
  res.json({ received: true });
});

// ============ STATUS ============
app.get('/api/pix-status', async (req, res) => {
  const { transactionId } = req.query;
  if (!transactionId) return res.status(400).json({ success: false });

  try {
    const r = await pool.query(`SELECT status FROM orders WHERE transaction_id = $1`, [transactionId]);
    if (r.rowCount === 0) return res.status(404).json({ success: false });
    const status = String(r.rows[0].status).toUpperCase();
    return res.json({ success: true, data: { status: status === 'PAID' ? 'PAID' : 'PENDING', transactionId } });
  } catch {
    return res.status(500).json({ success: false });
  }
});

// ============ HEALTH ============
app.get('/health', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true }); }
  catch { res.status(500).json({ ok: false }); }
});

app.listen(PORT, '0.0.0.0', () => console.log(`Servidor na porta ${PORT}`));
module.exports = app;
