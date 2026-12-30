/**
 * The after-cleaning techniques. Which technique a test belongs to is decided by the
 * server (TestDefinition.cleaningTechnique); screens never work it out.
 */
export type CleaningTechnique = "UV" | "HPLC" | "ICP" | "Other";

export const CLEANING_TECHNIQUES: CleaningTechnique[] = ["UV", "HPLC", "ICP", "Other"];
