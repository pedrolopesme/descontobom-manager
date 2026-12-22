-- Destino opcional para o usuário após copiar o cupom, distinto da URL de coleta.
ALTER TABLE coupons ADD COLUMN redirect_url TEXT NOT NULL DEFAULT '';
