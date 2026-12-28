import { defineDatabaseDriver } from "@mailorb/plugin-sdk";

export default defineDatabaseDriver({
	driver: "node-postgres",
	load: () => import("pg"),
});
