import Cloudflare from "cloudflare";
import "dotenv/config";

const CF_ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID!;
const CF_API_TOKEN = process.env.CLOUDFLARE_API_TOKEN;
const CUSTOM_DOMAIN = process.env.CUSTOM_DOMAIN;
const PROJECT_NAME = process.env.PROJECT_NAME || "moemail";
const DATABASE_NAME = process.env.DATABASE_NAME || "moemail-db";
const KV_NAMESPACE_NAME = process.env.KV_NAMESPACE_NAME || "moemail-kv";
const DATABASE_ID = process.env.DATABASE_ID;

const client = new Cloudflare({
  apiToken: CF_API_TOKEN,
  fetch: globalThis.fetch,
  maxRetries: 5,
  defaultHeaders: {
    "Accept-Encoding": "identity",
  },
});

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const getErrorCode = (error: unknown) => {
  if (typeof error === "object" && error !== null && "code" in error) {
    return String(error.code);
  }

  return undefined;
};

const getErrorMessage = (error: unknown) => {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
};

const isRetryableCloudflareError = (error: unknown) => {
  const code = getErrorCode(error);
  const message = getErrorMessage(error);

  return (
    code === "ERR_STREAM_PREMATURE_CLOSE" ||
    code === "ECONNRESET" ||
    code === "ETIMEDOUT" ||
    message.includes("Premature close") ||
    message.includes("fetch failed")
  );
};

const withCloudflareRetry = async <T>(operation: string, fn: () => Promise<T>): Promise<T> => {
  const maxAttempts = 5;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (!isRetryableCloudflareError(error) || attempt === maxAttempts) {
        throw error;
      }

      const delay = 1000 * 2 ** (attempt - 1);
      console.warn(
        `⚠️ ${operation} failed with a transient Cloudflare API error. Retrying in ${delay / 1000}s (${attempt}/${maxAttempts})...`
      );
      await sleep(delay);
    }
  }

  throw new Error(`${operation} failed after ${maxAttempts} attempts`);
};

export const getPages = async () => {
  const projectInfo = await withCloudflareRetry("Checking Pages project", () =>
    client.pages.projects.get(PROJECT_NAME, {
      account_id: CF_ACCOUNT_ID,
    })
  );

  return projectInfo;
};

export const createPages = async () => {
  console.log(`🆕 Creating new Cloudflare Pages project: "${PROJECT_NAME}"`);

  const project = await withCloudflareRetry("Creating Pages project", () =>
    client.pages.projects.create({
      account_id: CF_ACCOUNT_ID,
      name: PROJECT_NAME,
      production_branch: "main",
    })
  );

  if (CUSTOM_DOMAIN) {
    console.log("🔗 Setting pages domain...");

    await withCloudflareRetry("Setting Pages custom domain", () =>
      client.pages.projects.domains.create(PROJECT_NAME, {
        account_id: CF_ACCOUNT_ID,
        name: CUSTOM_DOMAIN,
      })
    );

    console.log("✅ Pages domain set successfully");
  }

  console.log("✅ Project created successfully");

  return project;
};

export const getDatabase = async () => {
  if (DATABASE_ID) {
    return {
      uuid: DATABASE_ID,
    }
  }

  const database = await withCloudflareRetry("Checking D1 database", () =>
    client.d1.database.get(DATABASE_NAME, {
      account_id: CF_ACCOUNT_ID,
    })
  );

  return database;
};

export const createDatabase = async () => {
  console.log(`🆕 Creating new D1 database: "${DATABASE_NAME}"`);

  const database = await withCloudflareRetry("Creating D1 database", () =>
    client.d1.database.create({
      account_id: CF_ACCOUNT_ID,
      name: DATABASE_NAME,
    })
  );

  console.log("✅ Database created successfully");

  return database;
};

export const getKVNamespaceList = async () => {
  return withCloudflareRetry("Listing KV namespaces", async () => {
    const kvNamespaces = [];

    for await (const namespace of client.kv.namespaces.list({
      account_id: CF_ACCOUNT_ID,
    })) {
      kvNamespaces.push(namespace);
    }

    return kvNamespaces;
  });
};

export const createKVNamespace = async () => {
  console.log(`🆕 Creating new KV namespace: "${KV_NAMESPACE_NAME}"`);

  const kvNamespace = await withCloudflareRetry("Creating KV namespace", () =>
    client.kv.namespaces.create({
      account_id: CF_ACCOUNT_ID,
      title: KV_NAMESPACE_NAME,
    })
  );

  console.log("✅ KV namespace created successfully");

  return kvNamespace;
};
