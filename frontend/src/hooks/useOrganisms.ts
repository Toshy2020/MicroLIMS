import { useEffect, useState } from "react";
import { masterDataOptions } from "../services/masterDataOptions";

export interface OrganismOption {
  id: number;
  // Row version, sent back as If-Match when this record is edited.
  version?: number;
  scientificName: string;
  atccNumber: string | null;
  commonName: string | null;
  genus?: string | null;
  description: string | null;
}

// Backs every organism picker in the app (Media Challenge Specs, Material
// form, Cryovial/Media Evaluation displays) with the one canonical
// Organism list, instead of each screen free-typing an organism name by
// hand. See backend Organism.cs for why this exists.
export function useOrganisms() {
  const [options, setOptions] = useState<OrganismOption[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = () => masterDataOptions.getOrganisms().then((data: OrganismOption[]) => {
    setOptions(data);
    setLoading(false);
  });

  useEffect(() => { reload(); }, []);

  const addNew = async (scientificName: string, atccNumber?: string | null, commonName?: string | null, description?: string | null, genus?: string | null) => {
    const created = await masterDataOptions.createOrganism(scientificName, atccNumber ?? null, commonName ?? null, description ?? null, genus ?? null);
    await reload();
    return created as OrganismOption;
  };

  const update = async (id: number, scientificName: string, atccNumber?: string | null, commonName?: string | null, description?: string | null, genus?: string | null) => {
    const updated = await masterDataOptions.updateOrganism(id, scientificName, atccNumber ?? null, commonName ?? null, description ?? null, options.find((o) => o.id === id)?.version, genus ?? null);
    await reload();
    return updated as OrganismOption;
  };

  const remove = async (id: number) => {
    await masterDataOptions.deleteOrganism(id);
    await reload();
  };

  return { options, loading, addNew, update, remove, reload };
}
