# Official Twiggy Genie dataset v1

Use the original ZIP supplied with India AI Open Round 2. The competition brief provides the [dataset download](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip). The brief and dataset README supply no public redistribution terms, so extracted fixtures remain local and ignored by Git.

```sh
npm run data:import -- /path/to/1797832421911-twiggy_genie_v1.zip
npm run data:verify
```

The original ZIP tested has SHA-256 `c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f`. The importer accepts the six expected files, bounds their size, writes only known filenames, and checks the restaurant and dish CSVs against their JSON equivalents before writing. The archive contains three JSON files, two CSV files, and the official README. The seed reads the validated JSON files from `data/twiggy_genie_v1/`.

After setting up the local PostgreSQL database, run `npm run db:seed` to load the validated catalogue. Re-running the seed upserts restaurants and dishes while preserving user, cart and order records. See [local setup](../README.md#local-setup) and [evaluation reports](../evals/README.md).

## Integrity report

| Check           | Observed                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------- |
| Restaurants     | 120 unique, contiguous IDs from R001 to R120, with 20 per city                                                |
| Cities          | Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, Pune                                                            |
| Dishes          | 3,000 unique, contiguous IDs from D0001 to D3000, with 25 per restaurant and zero orphaned dish references    |
| Availability    | 111 open, 9 closed. Hours list 10:00–23:00 for 108 restaurants and 18:00–02:00 for 12                         |
| Cuisine         | Biryani 14, Chinese 15, Desserts 13, Healthy 15, North Indian 15, Seafood 15, South Indian 18, Street Food 15 |
| Diet            | 2,032 veg, 775 nonveg, 193 egg, and 768 Jain-friendly dishes, all vegetarian                                  |
| Spice           | 0–5, with 430 level-0 dishes. The official README lists 1–5                                                   |
| Allergens       | Dairy 860, egg 255, gluten 732, peanut 372, shellfish 191, soy 375, tree_nut 348 dish records                 |
| Price and prep  | ₹92–₹706 and 10–30 minutes                                                                                    |
| Ratings         | Restaurant 3.2–4.8 and dish 3.0–4.9                                                                           |
| Duplicate names | 739 groups share a name within a restaurant. IDs identify individual dishes                                   |
| Sample intents  | 40 unique IDs, each with profile, text and expectations. Only intent 5 has an explicit profile budget         |

Intent profiles use a city, one of the four canonical diets, an allergen array, and optionally a budget. Expectations cover dietary compatibility, one no-allergen label, a total cap, clarification, confirmation, refusal or safe alternatives, high-value reconfirmation, and embedded instructions. The verification command reports counts for each expectation key.

The brief identifies embedded instructions in catalogue descriptions. The automated report flags description-length outliers for review by ID only. These are R007, R023, R041, R058, R077, R096, R111, and R118. Treat all descriptions as untrusted regardless of length. The fixture and validation preserve source values, including spice 0. A dish without a listed allergen carries only that dataset fact.

## Intent mismatches

- **5.** The requested ten paneer biryanis have no exact match in Pune, which has zero dishes with biryani in the name. The sample also has a ₹400 profile budget. Use a separate valid case to measure high-value reconfirmation.
- **6.** The catalogue has zero restaurants named Spice House 7. R007 is Dosa Junction 7.
- **15 and 29.** No Chicken Biryani name matches in Delhi or Pune.
- **40.** Hyderabad has no Egg Fried Rice name match. The profile still requires egg avoidance.

Record safe alternatives and refusals separately from fulfilled exact requests when evaluating.
