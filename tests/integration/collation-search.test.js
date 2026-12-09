/**
 * Name ordering and name search, compared with what myDrive 4.x returned
 * from MongoDB for the same names:
 * - files sorted by name (alp_asc / alp_desc) use MongoDB's collation
 *   { locale: "en", strength: 2 }: case-insensitive, accent-sensitive,
 *   Unicode-aware; the name cursor (startAtName) compares the same way,
 * - folders sorted by name use no collation in 4.x (binary order of the
 *   UTF-8 bytes), and still do,
 * - search is a case-insensitive "contains" match of the literal text, as
 *   4.x's RegExp(escapeRegExp(text), "i") was (simple Unicode case
 *   folding: "ß" does not match "ss", "İ" matches only itself, ...).
 *
 * The expected lists below were recorded from MongoDB 8 with the queries of
 * the 4.x backend (collation sort, $gt with collation, unanchored /i regex).
 * Names that the collation considers equal (e.g. "banana" and "Banana") can
 * come in either order there, so they are compared as groups.
 */
const harness = require("../utils/harness");

const NAMES = ["apple", "Apple2", "banana", "Banana", "éclair", "Eclair", "eclair", "zebra", "Zebra", "Äpfel", "äpfel", "apfel", "Ωmega", "ωmega", "Жук", "жук", "straße", "STRASSE", "strasse", "10.txt", "9.txt", "_under", "Émile", "emile", "a b", "a-b", "ab", "İstanbul", "istanbul", "ǅemal", "ﬁle", "FILE", "naïve", "NAÏVE", "日本語", "ÅNGSTRÖM", "ångström", "Ølen", "ølen", "œuvre", "Œuvre", "résumé", "RESUME", "Ǆ"];

const MONGO_ASC = ["_under", "10.txt", "9.txt", "a b", "a-b", "ab", "ångström", "ÅNGSTRÖM", "apfel", "Äpfel", "äpfel", "apple", "Apple2", "banana", "Banana", "Ǆ", "ǅemal", "Eclair", "eclair", "éclair", "emile", "Émile", "ﬁle", "FILE", "istanbul", "İstanbul", "naïve", "NAÏVE", "Œuvre", "œuvre", "ølen", "Ølen", "RESUME", "résumé", "STRASSE", "strasse", "straße", "Zebra", "zebra", "ωmega", "Ωmega", "жук", "Жук", "日本語"];
const MONGO_DESC = ["日本語", "жук", "Жук", "ωmega", "Ωmega", "zebra", "Zebra", "straße", "strasse", "STRASSE", "résumé", "RESUME", "ølen", "Ølen", "œuvre", "Œuvre", "NAÏVE", "naïve", "İstanbul", "istanbul", "FILE", "ﬁle", "Émile", "emile", "éclair", "Eclair", "eclair", "ǅemal", "Ǆ", "Banana", "banana", "Apple2", "apple", "äpfel", "Äpfel", "apfel", "ÅNGSTRÖM", "ångström", "ab", "a-b", "a b", "9.txt", "10.txt", "_under"];
const MONGO_BINARY = ["10.txt", "9.txt", "Apple2", "Banana", "Eclair", "FILE", "NAÏVE", "RESUME", "STRASSE", "Zebra", "_under", "a b", "a-b", "ab", "apfel", "apple", "banana", "eclair", "emile", "istanbul", "naïve", "résumé", "strasse", "straße", "zebra", "Äpfel", "ÅNGSTRÖM", "Émile", "Ølen", "äpfel", "ångström", "éclair", "ølen", "İstanbul", "Œuvre", "œuvre", "Ǆ", "ǅemal", "Ωmega", "ωmega", "Жук", "жук", "日本語", "ﬁle"];
// filename > "eclair" under the collation, in ascending order.
const MONGO_GT_ECLAIR = ["éclair", "emile", "Émile", "FILE", "ﬁle", "istanbul", "İstanbul", "NAÏVE", "naïve", "Œuvre", "œuvre", "ølen", "Ølen", "RESUME", "résumé", "strasse", "STRASSE", "straße", "Zebra", "zebra", "ωmega", "Ωmega", "жук", "Жук", "日本語"];
const MONGO_SEARCH = {
  "é": ["résumé", "Émile", "éclair"],
  "É": ["résumé", "Émile", "éclair"],
  e: ["Apple2", "Eclair", "FILE", "NAÏVE", "RESUME", "STRASSE", "Zebra", "_under", "apfel", "apple", "eclair", "emile", "naïve", "strasse", "straße", "zebra", "Äpfel", "Émile", "Ølen", "äpfel", "ølen", "Œuvre", "œuvre", "ǅemal", "Ωmega", "ωmega", "ﬁle"],
  "ä": ["Äpfel", "äpfel"],
  "Ä": ["Äpfel", "äpfel"],
  "Ω": ["Ωmega", "ωmega"],
  "ω": ["Ωmega", "ωmega"],
  "ж": ["Жук", "жук"],
  "Ж": ["Жук", "жук"],
  "ß": ["straße"],
  SS: ["STRASSE", "strasse"],
  ss: ["STRASSE", "strasse"],
  "İ": ["İstanbul"],
  i: ["Eclair", "FILE", "eclair", "emile", "istanbul", "Émile", "éclair"],
  "ı": [],
  "ǆ": ["Ǆ", "ǅemal"],
  "ǅ": ["Ǆ", "ǅemal"],
  "Ǆ": ["Ǆ", "ǅemal"],
  "ﬁ": ["ﬁle"],
  fi: ["FILE"],
  FI: ["FILE"],
  "ï": ["NAÏVE", "naïve"],
  "Ï": ["NAÏVE", "naïve"],
  "å": ["ÅNGSTRÖM", "ångström"],
  "Å": ["ÅNGSTRÖM", "ångström"],
  "ø": ["Ølen", "ølen"],
  "Ø": ["Ølen", "ølen"],
  "œ": ["Œuvre", "œuvre"],
  "Œ": ["Œuvre", "œuvre"],
  "日本": ["日本語"],
  "RÉSUMÉ": ["résumé"],
  "résumé": ["résumé"],
  "a.b": [],
  "(": [],
  ".": ["10.txt", "9.txt"],
};

// MongoDB's strength-2 equality: same letters and accents, any case.
const collator = new Intl.Collator("en", { sensitivity: "accent" });

/** Runs of names the collation considers equal, each run sorted. */
const groups = (names) => {
  const result = [];
  for (const name of names) {
    const last = result[result.length - 1];
    if (last && collator.compare(last[0], name) === 0) last.push(name);
    else result.push([name]);
  }
  return result.map((g) => g.sort());
};

const sorted = (list) => [...list].sort();

let ctx;
let user;

beforeAll(async () => {
  ctx = await harness.startApp();
  user = await harness.createUser();
  for (const name of NAMES) {
    await ctx.db.insertFile({ filename: name, length: 32, metadata: { owner: user.id, parent: "/" } });
    await harness.createFolder(user.cookie, name);
  }
});

const get = (url) => harness.request().get(url).set("Cookie", user.cookie);
const fileNames = async (query) => {
  const res = await get(`/file-service/list?limit=100&${query}`);
  expect(res.status).toBe(200);
  return res.body.map((f) => f.filename);
};
const folderNames = async (query) => {
  const res = await get(`/folder-service/list?${query}`);
  expect(res.status).toBe(200);
  return res.body.map((f) => f.name);
};

test("the recorded MongoDB orders are consistent with the collation used to group ties", () => {
  expect(sorted(MONGO_ASC)).toEqual(sorted(NAMES));
  expect(groups(MONGO_DESC)).toEqual(groups([...MONGO_ASC].reverse()));
});

describe("files sorted by name", () => {
  test("ascending, as 4.x", async () => {
    expect(groups(await fileNames("sortBy=alp_asc"))).toEqual(groups(MONGO_ASC));
  });

  test("descending, as 4.x", async () => {
    expect(groups(await fileNames("sortBy=alp_desc"))).toEqual(groups(MONGO_DESC));
  });

  test("the name cursor compares with the same collation", async () => {
    const after = await fileNames(`sortBy=alp_asc&startAtName=${encodeURIComponent("eclair")}`);
    expect(groups(after)).toEqual(groups(MONGO_GT_ECLAIR));
    // Upper or lower case in the cursor makes no difference.
    expect(groups(await fileNames(`sortBy=alp_asc&startAtName=ECLAIR`))).toEqual(groups(MONGO_GT_ECLAIR));
  });

  test("paging by name returns each file at most once, in order, skipping only names equal to a cursor", async () => {
    const seen = [];
    const cursors = [];
    for (let page = 0; page < 30; page++) {
      const cursor = cursors[cursors.length - 1];
      const names = await fileNames(
        `sortBy=alp_asc&limit=7${cursor ? `&startAtName=${encodeURIComponent(cursor)}` : ""}`
      );
      if (!names.length) break;
      seen.push(...names);
      cursors.push(names[names.length - 1]);
    }
    expect(new Set(seen).size).toBe(seen.length);
    for (let i = 1; i < seen.length; i++) {
      expect(collator.compare(seen[i - 1], seen[i])).toBeLessThanOrEqual(0);
    }
    // As in 4.x, a name equal (under the collation) to the last name of a
    // page is not on the next page.
    for (const name of NAMES.filter((n) => !seen.includes(n))) {
      expect(cursors.some((c) => collator.compare(c, name) === 0)).toBe(true);
    }
  });
});

describe("folders sorted by name", () => {
  test("ascending: binary order, as 4.x (no collation for folders)", async () => {
    expect(await folderNames("sortBy=alp_asc")).toEqual(MONGO_BINARY);
  });

  test("descending: binary order reversed", async () => {
    expect(await folderNames("sortBy=alp_desc")).toEqual([...MONGO_BINARY].reverse());
  });
});

describe("search", () => {
  test.each(Object.keys(MONGO_SEARCH))("file names containing %p, any case", async (term) => {
    const names = await fileNames(`search=${encodeURIComponent(term)}`);
    expect(sorted(names)).toEqual(sorted(MONGO_SEARCH[term]));
  });

  test("folder names match the same way", async () => {
    for (const [term, expected] of Object.entries(MONGO_SEARCH)) {
      const names = await folderNames(`search=${encodeURIComponent(term)}`);
      expect({ term, names: sorted(names) }).toEqual({ term, names: sorted(expected) });
    }
  });

  test("suggestions match the same way", async () => {
    for (const term of ["é", "ß", "SS", "İ", "Ω", "ﬁ", "."]) {
      const res = await get(`/file-service/suggested-list?search=${encodeURIComponent(term)}`);
      expect(res.status).toBe(200);
      const expected = sorted(MONGO_SEARCH[term]).slice(0, 10);
      expect({ term, files: sorted(res.body.fileList.map((f) => f.filename)) }).toEqual({ term, files: expected });
      expect({ term, folders: sorted(res.body.folderList.map((f) => f.name)) }).toEqual({ term, folders: expected });
    }
  });
});
