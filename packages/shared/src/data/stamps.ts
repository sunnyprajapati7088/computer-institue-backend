export interface StampTypeSeed {
  name: string;
  size: string;
  price: number;
  description: string;
}

/** The 10 stamp types on the site123 site. */
export const STAMP_TYPES: StampTypeSeed[] = [
  { name: "Self-Inking Stamp", size: "38 x 14 mm", price: 300, description: "A neat self-inking stamp with a built-in ink pad — ideal for daily office use and signatures." },
  { name: "Custom Name Stamp", size: "38 x 14 mm", price: 300, description: "Personalised name stamp for books, files and shop records." },
  { name: "Square Stamp", size: "25 x 25 mm", price: 320, description: "Compact square stamp that fits short names, codes and initials." },
  { name: "Round Stamp", size: "40 mm diameter", price: 350, description: "Classic round stamp for institutes, associations and official markings." },
  { name: "Office Stamp", size: "50 x 20 mm", price: 380, description: "Everyday office stamp for receiving, verified and paid markings." },
  { name: "Advocate Stamp", size: "50 x 15 mm", price: 400, description: "Advocate name and chamber stamps for legal documents and files." },
  { name: "Rectangle Stamp", size: "58 x 22 mm", price: 400, description: "Wide rectangle stamp for addresses, names and multi-line text." },
  { name: "School Stamp", size: "60 x 25 mm", price: 420, description: "School and coaching stamps for admission, attendance and receipts." },
  { name: "Bank Stamp", size: "55 x 20 mm", price: 450, description: "Bank and finance stamps for passbooks, forms and counters." },
  { name: "Notary Stamp", size: "45 x 20 mm", price: 500, description: "Notary public stamps with name, registration number and seal." },
];
