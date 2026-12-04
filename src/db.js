const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('render.com')
    ? { rejectUnauthorized: false }
    : false
});

async function initDatabase() {
  const query = `
    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
      transaction_id VARCHAR(255) UNIQUE NOT NULL,
      name VARCHAR(255) NOT NULL,
      email VARCHAR(255),
      phone VARCHAR(50),
      document VARCHAR(20),
      amount NUMERIC(10,2) NOT NULL,
      status VARCHAR(20) DEFAULT 'PENDING',
      items JSONB,
      coupon VARCHAR(50),
      discount NUMERIC(10,2) DEFAULT 0,
      paid_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_orders_transaction_id ON orders(transaction_id);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
  `;
  try {
    await pool.query(query);
    console.log('Banco inicializado.');
  } catch (err) {
    console.error('Erro ao inicializar banco:', err.message);
  }
}

module.exports = { pool, initDatabase };
