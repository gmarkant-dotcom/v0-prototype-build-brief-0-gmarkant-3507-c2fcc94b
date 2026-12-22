# Test script: vendor expertise (migration 125)

Agency account: **gmarkant@gmail.com** (owner of its organization, so it sees the admin controls).
Vendor account: **gmarkant@icloud.com**. Report: `docs/vendor-expertise-report.md`.

Run part A on the deployed code BEFORE 125 is applied, then apply 125 (its pre-apply test first), then
run part B. Every step has one pass condition; record PASS or FAIL beside it. Use test terms only; tags
cannot be deleted from the UI once they are on a vendor, only merged.

## A. Before 125 is applied (the code must hide everything)

| # | Do | Pass condition |
|---|---|---|
| A1 | Sign in as gmarkant@gmail.com and open https://withligament.com/agency/pool | The filter card reads Type, Status, Legal Status, Discipline, Designations, Insurance, with **no Expertise row**. |
| A2 | Look at any card in Active vendors, Invited and Discovered | No "Expertise" control and no tag chips on any card. |
| A3 | Click **Add vendor** | The modal has Basic Information, Contact Information and Notes, and **no Expertise section**. Cancel. |
| A4 | Open the browser console and reload https://withligament.com/agency/pool | Nothing shows on the page. The browser itself lists two failed requests (404) for `vendor_expertise_tags` and `vendor_expertise_assignments`; that is how the page learns the tables are not there, and it stops once 125 is applied. No `[vendor-expertise]` message. |

## B. After 125 is applied

| # | Do | Pass condition |
|---|---|---|
| B1 | Open https://withligament.com/agency/pool | An **Expertise:** row directly after Designations reads "No expertise yet. Add one from any vendor card below, or from a vendor profile." Every card shows a small outlined **Add expertise** button. |
| B2 | On an Active vendors card, click **Add expertise**. Type `Theatrical lighting`, press Enter, click **Save expertise** | The dialog closes; the card shows a `Theatrical lighting` chip and an **Edit expertise** button. The **Expertise:** row now has one chip, `Theatrical lighting`, and the note "Private to your organization". |
| B3 | On a second Active vendors card, click **Add expertise** and type `THEATRICAL-lighting!` | The hint reads "“Theatrical lighting” is already in your list. Press Enter to use it." Press Enter: the chip shows **without** "(new)". Save. The Expertise row still has exactly one chip. |
| B4 | On a third card, click **Add expertise** and type `Theatrical lightning` | "Did you mean **Theatrical lighting**? Or press Add to create “Theatrical lightning”." Click **Theatrical lighting**: it is selected. Cancel (nothing saved). |
| B5 | Same dialog, type `lighting theatrical` | "Did you mean Theatrical lighting?" appears (same words, other order). Cancel. |
| B6 | On the first card (B2), click **Edit expertise**, type `Rigging`, press Enter, save | The card shows two chips, `Rigging` and `Theatrical lighting`. The Expertise row shows both. |
| B7 | In the Expertise row click `Theatrical lighting` | Active vendors shows only the two vendors from B2 and B3; the summary line reads "Active vendors 2 of N". |
| B8 | Also click `Rigging` | Only the B2 vendor remains (every selected term must match, as Designations). Click both chips again: the full list returns. |
| B9 | Click **Add vendor**. Company `Expertise Test Co`, email `gmarkant+expertise1@gmail.com`. In Expertise pick `Rigging` from the list and add a new term `Projection mapping`. Click **Add Vendor** | The vendor appears in **Discovered** with chips `Projection mapping` and `Rigging`. The Expertise row now has three chips. |
| B10 | Click `Projection mapping` in the Expertise row | All three columns narrow (owner ruling 2026-12-22): Discovered shows only `Expertise Test Co`; Active vendors and Invited are empty and say so. Clear the chip. |
| B11 | In the Expertise row click **Rename, merge or delete** | A "Manage expertise" dialog lists the three terms with vendor counts (Theatrical lighting 2, Rigging 2, Projection mapping 1). |
| B12 | Rename `Projection mapping` to `rigging` | "“Rigging” already exists. Merge into it instead." **Save name** is disabled. |
| B13 | Rename `Projection mapping` to `Projection and video` and save | The notice reads `Renamed to "Projection and video".`; the Discovered card chip and the Expertise row show the new name. |
| B14 | On the second card (B3), click **Edit expertise**, add a new term `Stage rigging`, save. Then **Rename, merge or delete**, click the merge icon on `Stage rigging`, choose `Rigging`, click **Merge** | The notice names both terms. `Stage rigging` is gone from the list and the Expertise row; the B3 card now shows `Rigging` and `Theatrical lighting`. Rigging's count is 3. |
| B15 | Sign out. Sign in as gmarkant@icloud.com and open https://withligament.com/partner | Nothing on the vendor portal mentions expertise or any of the terms above. |
| B16 | Still as the vendor, open https://withligament.com/agency/pool | The vendor account does not get the agency pool's Expertise row (it is redirected or sees no agency data). |
| B17 | Sign back in as gmarkant@gmail.com. On https://withligament.com/agency/pool remove `Expertise Test Co` from Discovered | It leaves the pool. The Expertise row is unchanged (terms stay in the vocabulary). |
| B18 | On any card add a new term `Delete me` and save, then **Edit** it off again and save. Open **Rename, merge or delete** and click the bin icon on `Delete me`, then **Delete** | Only a term with 0 vendors has a bin icon. The notice reads `Deleted "Delete me".` and the term leaves the Expertise row. |
| B19 | On the B2 card click **View profile** | An **Expertise** section directly below Capabilities & Bio, labeled "Private to your agency - not visible to the vendor", shows the same tags as the card and an **Edit expertise** button. |
| B20 | Click **Edit expertise**, add `Profile test`, save, then click **Back to Vendor Pool** | The profile shows the new tag at once. The card and the Expertise row show it without a reload. |

## C. Not testable in the browser today (covered by `125_preapply_test.sql`)

- A member who is not an admin cannot rename, merge or delete (M4 to M6): there is no second member in the test
  organization.
- A second paid lead agency cannot read or write the first's terms (X8 to X10, INCONCLUSIVE by design),
  and raw PostgREST reads or writes by a vendor or anon (V1 to V7, Z1 to Z5).
