import { defineDatabaseDriver } from "@mailorb/plugin-sdk";

export default defineDatabaseDriver({
	driver: "neon",
	load: () => import("@neondatabase/serverless"),
});
