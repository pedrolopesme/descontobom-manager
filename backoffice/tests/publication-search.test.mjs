import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { buildPublicationQuery, publicationMatch } from '../src/publication-search.ts';

function fixture() {
 const db = new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE products(id TEXT PRIMARY KEY,name TEXT,discounted_price REAL,full_price REAL,picture TEXT,url TEXT,deleted_at TEXT);
 CREATE VIRTUAL TABLE products_fts USING fts5(name,tokenize='unicode61 remove_diacritics 2');
 CREATE TABLE publishings(id INTEGER PRIMARY KEY,publish_on TEXT,deleted_at TEXT);
 CREATE TABLE catalog_latest(product_id TEXT PRIMARY KEY,publishing_id INTEGER,slug TEXT,store_id INTEGER,publish_on TEXT,price REAL,discount REAL);
 CREATE INDEX idx_catalog_latest_date ON catalog_latest(publish_on DESC,publishing_id DESC);
 CREATE INDEX idx_catalog_latest_store_date ON catalog_latest(store_id,publish_on DESC,publishing_id DESC);
 CREATE INDEX idx_catalog_latest_price ON catalog_latest(price,publishing_id DESC);
 CREATE INDEX idx_catalog_latest_discount ON catalog_latest(discount DESC,publishing_id DESC);
 CREATE TABLE catalog_category_listing(category_id INTEGER,product_id TEXT,publishing_id INTEGER,publish_on TEXT,price REAL,discount REAL,store_id INTEGER,PRIMARY KEY(category_id,product_id));
 CREATE INDEX idx_category_listing_date ON catalog_category_listing(category_id,publish_on DESC,publishing_id DESC);
 CREATE INDEX idx_category_listing_price ON catalog_category_listing(category_id,price,publishing_id DESC);
 CREATE INDEX idx_category_listing_discount ON catalog_category_listing(category_id,discount DESC,publishing_id DESC);
 CREATE TABLE stores(id INTEGER PRIMARY KEY,name TEXT);
 CREATE TABLE categories(id INTEGER PRIMARY KEY,deleted_at TEXT);
 CREATE TABLE product_categories(product_id TEXT,category_id INTEGER);
 INSERT INTO stores VALUES(1,'Amazon'),(2,'Shopee'); INSERT INTO categories VALUES(10,NULL),(20,NULL);
 INSERT INTO products VALUES('a','Creme Hidratante Facial',20,40,'','',NULL),('b','Loção Hidratante Corporal',10,10,'','',NULL),('c','Café Torrado',30,60,'','',NULL),('d','Creme Hidratante antigo',9,10,'','','2026-01-01'),('e','Creme para cabelo',15,20,'','',NULL);
 INSERT INTO products_fts(rowid,name) SELECT rowid,name FROM products;
 INSERT INTO publishings VALUES(1,'2026-01-01',NULL),(2,'2026-01-03',NULL),(3,'2026-01-02',NULL),(4,'2026-01-04',NULL),(5,'2026-01-05',NULL);
 INSERT INTO catalog_latest VALUES('a',1,'a',1,'2026-01-01',20,50),('b',2,'b',2,'2026-01-03',10,0),('c',3,'c',1,'2026-01-02',30,50),('d',4,'d',1,'2026-01-04',9,10),('e',5,'e',1,'2026-01-05',15,25);
 INSERT INTO product_categories VALUES('a',10),('b',10),('c',20),('d',10);
 INSERT INTO catalog_category_listing SELECT pc.category_id,cl.product_id,cl.publishing_id,cl.publish_on,cl.price,cl.discount,cl.store_id FROM product_categories pc JOIN catalog_latest cl ON cl.product_id=pc.product_id;`);
 return db;
}
const defaults={q:'',store:'',category:'',sort:'recent',offset:0};
function run(db,filters={},page=30) { const q=buildPublicationQuery({...defaults,...filters},page); return db.prepare(q.sql).all(...q.binds).map(r=>r.product_id); }

test('busca FTS encontra prefixos e ignora acentos, combinando filtros',()=>{const db=fixture();assert.deepEqual(run(db,{q:'hidra'}),['b','a']);assert.deepEqual(run(db,{q:'locao hidratante',store:'2',category:'10'}),['b']);assert.deepEqual(run(db,{q:'creme',category:'none'}),['e']);assert.deepEqual(run(db,{q:'cafe'}),['c']);assert.deepEqual(run(db,{q:'+++ --'}),[]);db.close()});
test('filtro de categoria e loja preserva ordenação e paginação',()=>{const db=fixture();assert.deepEqual(run(db,{category:'10'}),['b','a']);assert.deepEqual(run(db,{category:'10',sort:'price_asc'}),['b','a']);assert.deepEqual(run(db,{category:'10',store:'1'}),['a']);assert.deepEqual(run(db,{category:'none'}),['e']);assert.deepEqual(run(db,{category:'10',offset:1},1),['a']);db.close()});
test('entrada não injeta operadores FTS ou SQL',()=>{assert.equal(publicationMatch('x OR "y" -z'), '"x"* "OR"* "y"* "z"*'); const db=fixture();assert.doesNotThrow(()=>run(db,{q:'" OR (x*)'}));db.close()});
