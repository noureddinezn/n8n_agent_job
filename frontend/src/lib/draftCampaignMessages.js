const openings = [
  (company) => 'Je vous adresse une candidature spontanée pour rejoindre ' + company + '.',
  (company) => 'Je souhaite vous proposer ma candidature pour une opportunité au sein de ' + company + '.',
  (company) => 'Je me permets de vous contacter pour vous présenter mon profil et mon intérêt pour ' + company + '.',
  (company) => 'Dans le cadre de ma recherche professionnelle, je souhaite présenter ma candidature à ' + company + '.',
  (company) => 'J’aimerais contribuer aux projets de ' + company + ' et vous adresse à ce titre ma candidature.',
  (company) => 'Je vous écris pour savoir si mon profil pourrait répondre à un besoin actuel ou à venir chez ' + company + '.',
]

const contributions = [
  'Je souhaite mettre mes compétences au service de projets concrets et progresser auprès de votre équipe.',
  'Mon objectif est de contribuer à des missions utiles, en m’adaptant aux besoins et aux méthodes de votre équipe.',
  'Je cherche un environnement où je pourrai approfondir ma pratique et prendre part à des projets suivis dans la durée.',
  'Je souhaite rejoindre une équipe avec laquelle je pourrai partager mes compétences et continuer à me former.',
  'Une collaboration avec votre équipe serait l’occasion de mettre en pratique mes connaissances et de participer à vos projets.',
  'La perspective de travailler sur des besoins concrets et de développer mon expérience au sein de votre équipe me motive.',
]

const closings = [
  'Je reste à votre disposition pour vous transmettre mon CV et convenir d’un échange.',
  'Si mon profil peut vous intéresser, je peux vous présenter mon parcours lors d’un entretien.',
  'Je vous remercie de votre attention et reste disponible pour un premier échange.',
  'Ce serait un plaisir d’échanger avec vous sur vos besoins. Je peux vous transmettre mon CV à votre convenance.',
  'Pourriez-vous m’indiquer si une candidature spontanée serait utile à votre équipe ? Je reste disponible pour en discuter.',
  'Je peux vous communiquer mon CV et échanger avec vous sur les missions auxquelles je pourrais contribuer.',
]

const subjectPrefixes = [
  'Candidature spontanée',
  'Présentation de candidature',
  'Candidature pour rejoindre votre équipe',
  'Candidature et proposition d’échange',
]

function line(value, limit) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, limit) : ''
}

export function draftCampaignMessages(rows, { role, profileLine, skills } = {}) {
  const roleLabel = line(role, 55)
  const introduction = line(profileLine, 350)
  const relevantSkills = (Array.isArray(skills) ? skills : [])
    .slice(0, 3).map((skill) => line(skill, 45)).filter(Boolean).join(', ')

  return rows.map((row, index) => {
    const company = line(row.name, 85) || 'votre entreprise'
    const sector = line(row.industry, 90)
    const profileFacts = [
      introduction,
      relevantSkills && 'Mes compétences principales couvrent ' + relevantSkills + '.',
    ].filter(Boolean).join(' ')
    const sectorContext = sector && 'Je m’intéresse aux opportunités dans votre secteur (' + sector + ').'
    const body = [
      'Madame, Monsieur,',
      openings[index % openings.length](company),
      profileFacts,
      [sectorContext, contributions[Math.floor(index / openings.length) % contributions.length]].filter(Boolean).join(' '),
      closings[Math.floor(index / (openings.length * contributions.length)) % closings.length],
      'Cordialement,',
    ].filter(Boolean).join('\n\n')
    const subject = [subjectPrefixes[index % subjectPrefixes.length], roleLabel, company].filter(Boolean).join(' – ').slice(0, 170)

    return { ...row, subject, message: body }
  })
}

