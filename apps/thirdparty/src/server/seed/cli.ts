/** `pnpm db:seed`: resets the integrator's data to the demo state. */
import { seedThirdparty } from "./thirdparty";

const result = await seedThirdparty();
console.log(JSON.stringify(result, null, 2));
process.exit(0);
