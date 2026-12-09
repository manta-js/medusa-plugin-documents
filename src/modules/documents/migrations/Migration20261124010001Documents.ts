import { Migration20261124010000 } from "./Migration20261124010000";

// The historical timestamp is shared by Documents and Purchase Rules. Medusa
// uses a shared migration ledger, so initialize this module under its own name.
// Additive IF NOT EXISTS statements preserve already-installed data.
export class Migration20261124010001Documents extends Migration20261124010000 {
  override async down(): Promise<void> {}
}
