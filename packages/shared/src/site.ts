/** Business facts shown across the site. Source: live site123 site (analysed 12 Dec 2026). */
export const SITE = {
  name: "VISHAL COMPUTERS SEOHARA",
  shortName: "Vishal Computers",
  nameHi: "विशाल कंप्यूटर्स सेोहारा",
  educationBrand: "VISHAL COMPUTER EDUCATION",
  tagline: "Computer Education | Janseva Kendra | Custom Stamp & Mohar",
  taglineHi: "कंप्यूटर शिक्षा, जनसेवा केंद्र एवं कस्टम स्टाम्प – एक ही जगह।",
  description:
    "Seohara's trusted multi-service centre — computer education, Janseva Kendra digital services and custom rubber stamps.",
  phones: ["9084569937", "7505698729"] as const,
  whatsapp: "919084569937",
  address: {
    line1: "Mohalla Milkiyan, Near Santoshi Mata Mandir, Palanpur Road",
    town: "Seohara",
    district: "Bijnor",
    state: "Uttar Pradesh",
    country: "India",
  },
  hours: "Mon–Sat 9:00 AM – 7:00 PM",
  hoursLong: "Monday to Saturday, 9:00 AM - 7:00 PM",
  stats: [
    { value: "13+", label: "Computer Courses" },
    { value: "15+", label: "Janseva Services" },
    { value: "10+", label: "Stamp Types" },
    { value: "100%", label: "Job-Focused Training" },
  ],
  studentsServed: "500+",
} as const;

export const fullAddress = (): string => {
  const a = SITE.address;
  return `${a.line1}, ${a.town}, ${a.district}, ${a.state}, ${a.country}`;
};

export const whatsappLink = (text?: string): string =>
  `https://wa.me/${SITE.whatsapp}${text ? `?text=${encodeURIComponent(text)}` : ""}`;

export const telLink = (phone: string): string => `tel:${phone}`;

export const formatINR = (amount: number): string => `₹${amount.toLocaleString("en-IN")}`;
