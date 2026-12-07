/**
 * One Postgres database, three systems. Each file is a system that would be
 * separate in real life; code for one system never reads another's tables.
 *
 * - google:    the simulated Google (Calendar v3 + OAuth token endpoint)
 * - chaperone: the middleware the customer (Hooli) owns
 * - thirdparty: the simulated third-party integrator (seeded as "Zynq")
 *
 * The demo is shared and single-tenant (Hooli), so there is no org_id.
 */
export * from "./google";
export * from "./chaperone";
export * from "./thirdparty";
