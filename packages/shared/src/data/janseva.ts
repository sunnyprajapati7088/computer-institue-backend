export interface JansevaGroupSeed {
  key: string;
  name: string;
  nameHi: string;
  services: { slug: string; name: string; description: string }[];
}

/** Janseva Kendra services exactly as grouped on the site123 site. */
export const JANSEVA_GROUPS: JansevaGroupSeed[] = [
  { key: "aadhaar", name: "Aadhaar Services", nameHi: "आधार सेवाएँ", services: [
    { slug: "aadhaar-mobile-update", name: "Aadhaar Mobile Update", description: "Update the mobile number linked to your Aadhaar." },
    { slug: "aadhaar-address-update", name: "Aadhaar Address Update", description: "Change or correct the address on your Aadhaar." },
    { slug: "aadhaar-email-update", name: "Aadhaar Email Update", description: "Add or update the email linked to your Aadhaar." },
    { slug: "aadhaar-assistance", name: "Aadhaar Assistance", description: "Downloads, printouts and general Aadhaar help." },
  ] },
  { key: "pan", name: "PAN Services", nameHi: "पैन सेवाएँ", services: [
    { slug: "new-pan-card", name: "New PAN Card", description: "Apply for a fresh PAN card with full support." },
    { slug: "pan-correction", name: "PAN Correction", description: "Correct name, date of birth or other details." },
    { slug: "pan-reprint", name: "PAN Reprint", description: "Get a reprint of your existing PAN card." },
  ] },
  { key: "certificates", name: "Certificates", nameHi: "प्रमाणपत्र", services: [
    { slug: "income-certificate", name: "Income Certificate", description: "Apply for an income certificate online." },
    { slug: "caste-certificate", name: "Caste Certificate", description: "Apply for SC / ST / OBC caste certificates." },
    { slug: "residence-certificate", name: "Residence Certificate", description: "Apply for a domicile / residence certificate." },
    { slug: "other-certificates", name: "Other Certificates", description: "Domicile, character and similar certificates." },
  ] },
  { key: "schemes", name: "Government Schemes", nameHi: "सरकारी योजनाएँ", services: [
    { slug: "ayushman-card", name: "Ayushman Card", description: "Apply and download your Ayushman Bharat card." },
    { slug: "e-shram-card", name: "E-Shram Card", description: "Register for the E-Shram worker card." },
    { slug: "labour-card", name: "Labour Card", description: "Apply for a labour / construction worker card." },
    { slug: "voter-card", name: "Voter Card", description: "New voter ID and correction applications." },
    { slug: "ration-card", name: "Ration Card", description: "New ration card and member addition requests." },
  ] },
  { key: "other", name: "Other Services", nameHi: "अन्य सेवाएँ", services: [
    { slug: "passport", name: "Passport", description: "Passport application and appointment help." },
    { slug: "pcc", name: "PCC", description: "Police Clearance Certificate applications." },
    { slug: "driving-licence", name: "Driving Licence", description: "Learner and DL application assistance." },
    { slug: "pf-withdrawal", name: "PF Withdrawal", description: "EPF withdrawal and transfer requests." },
    { slug: "uan-kyc", name: "UAN / KYC", description: "UAN activation and e-KYC updates." },
    { slug: "online-forms", name: "Online Forms", description: "Government and job online form filling." },
    { slug: "banking-assistance", name: "Banking Assistance", description: "Account opening and banking form help." },
    { slug: "money-transfer", name: "Money Transfer", description: "Reliable domestic money transfer service." },
    { slug: "pvc-cards", name: "PVC Cards", description: "Aadhaar, PAN and ID PVC card printing." },
    { slug: "application-writing", name: "Application Writing", description: "Letters and applications composed and printed." },
  ] },
];

export const JANSEVA_HIGHLIGHTS = [
  { title: "Fast Processing", text: "Applications submitted the same day." },
  { title: "Guided Help", text: "We explain each step and required documents." },
  { title: "Fair Charges", text: "Government fees plus a small service charge." },
];

export const JANSEVA_DISCLAIMER =
  "All services are subject to official eligibility and government portal requirements — approval and timelines rest with the concerned department. This is a private Janseva Kendra service centre and is not an official government website.";
