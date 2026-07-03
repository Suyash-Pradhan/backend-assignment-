import { db } from './client.js';
import { products } from './schema.js';

console.log('Seeding database...');

const [product] = await db
  .insert(products)
  .values({ name: 'Flash Sale Sneakers', stock: 100 })
  .returning();

console.log(`Created product: ${product.name} (id: ${product.id}) with 100 units`);
console.log('\nSet this in your load-test/test.js:');
console.log(`  PRODUCT_ID = '${product.id}'`);
process.exit(0);
