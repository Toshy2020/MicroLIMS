import { describe, expect, it } from "vitest";
import {
  MAX_FAVOURITES,
  MAX_FAVOURITES_BYTES,
  byteLength,
  canonicalFavouritePath,
  parseFavourites,
  resolveFavourite,
  serialiseFavourites,
  viewFavouriteTarget,
  type Favourite
} from "./favourites";

describe("favourites storage format", () => {
  it("15 view favourites with 7-digit ids serialise under 2,000 bytes", () => {
    const items: Favourite[] = Array.from({ length: MAX_FAVOURITES }, (_, i) => ({
      t: "v",
      // The longest table key in the registry.
      table: "documentControl.library",
      view: 1_000_000 + i
    }));
    const json = serialiseFavourites(items);
    expect(byteLength(json)).toBeLessThan(MAX_FAVOURITES_BYTES);
    expect(parseFavourites(json)).toEqual(items);
  });

  it("keeps what is valid from a damaged value and never throws", () => {
    expect(parseFavourites("not json")).toEqual([]);
    expect(parseFavourites('{"t":"p"}')).toEqual([]);
    expect(parseFavourites('[{"t":"p","path":"/a"},{"t":"x"},{"t":"p","path":"/a"},{"t":"v","table":"t","view":"3"}]')).toEqual([
      { t: "p", path: "/a" }
    ]);
  });

  it("opens a view on its table's page", () => {
    expect(viewFavouriteTarget("inventory.equipment", 7)).toBe("/inventory/equipment?view=7");
    expect(viewFavouriteTarget("labConfig.equipmentSettings", 4)).toBe("/laboratory-configuration/equipment?view=4");
    expect(viewFavouriteTarget("labConfig.items", 4)).toBe("/laboratory-configuration/items?view=4");
    expect(viewFavouriteTarget("labConfig.testMaster", 4)).toBe("/laboratory-configuration/test-master?view=4");
    expect(viewFavouriteTarget("unknown.table", 7)).toBeNull();
  });

  it("keeps ?lab= on Equipment settings favourites and resolves retired fp-instruments to ?lab=FP", () => {
    const pages = new Map([["/laboratory-configuration/equipment", { label: "Equipment settings", path: "/laboratory-configuration/equipment" }]]);
    expect(canonicalFavouritePath("/laboratory-configuration/equipment", "?lab=FP&tab=ready&q=hplc", { labCodes: ["FP"] }))
      .toBe("/laboratory-configuration/equipment?lab=FP");
    expect(canonicalFavouritePath("/laboratory-configuration/equipment", "?lab=MICRO", { labCodes: ["FP"] }))
      .toBeNull();

    const resolvedFp = resolveFavourite({ t: "p", path: "/laboratory-configuration/fp-instruments" }, pages, [], { labCodes: ["FP"] });
    expect(resolvedFp.available).toBe(true);
    expect(resolvedFp.to).toBe("/laboratory-configuration/equipment?lab=FP");
    expect(resolvedFp.label).toBe("Equipment settings (FP)");

    const blockedFp = resolveFavourite({ t: "p", path: "/laboratory-configuration/fp-instruments" }, pages, [], { labCodes: ["MICRO"] });
    expect(blockedFp.available).toBe(false);
    expect(blockedFp.to).toBeNull();
  });

  it("keeps ?lab= on Test masters favourites and resolves retired fp-test-master and rm-pm-test-master with lab and area", () => {
    const pages = new Map([["/laboratory-configuration/test-master", { label: "Test masters", path: "/laboratory-configuration/test-master" }]]);
    expect(canonicalFavouritePath("/laboratory-configuration/test-master", "?lab=FP&area=rmpm&status=frozen", { labCodes: ["FP"] }))
      .toBe("/laboratory-configuration/test-master?lab=FP");
    expect(canonicalFavouritePath("/laboratory-configuration/test-master", "?lab=MICRO", { labCodes: ["FP"] }))
      .toBeNull();

    const resolvedFp = resolveFavourite({ t: "p", path: "/laboratory-configuration/fp-test-master" }, pages, [], { labCodes: ["FP"] });
    expect(resolvedFp.available).toBe(true);
    expect(resolvedFp.to).toBe("/laboratory-configuration/test-master?lab=FP&area=fp");
    expect(resolvedFp.label).toBe("Test masters (FP)");

    const resolvedRmPm = resolveFavourite({ t: "p", path: "/laboratory-configuration/rm-pm-test-master" }, pages, [], { labCodes: ["FP"] });
    expect(resolvedRmPm.available).toBe(true);
    expect(resolvedRmPm.to).toBe("/laboratory-configuration/test-master?lab=FP&area=rmpm");
    expect(resolvedRmPm.label).toBe("Test masters (FP)");

    const blocked = resolveFavourite({ t: "p", path: "/laboratory-configuration/fp-test-master" }, pages, [], { labCodes: ["MICRO"] });
    expect(blocked.available).toBe(false);
    expect(blocked.to).toBeNull();
  });
});
