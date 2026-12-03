'use strict';
// Especialidades que o profissional escolhe (no cadastro e depois no perfil): no mínimo uma, sem máximo.
// Lista única para todas as profissões, separada em grupos só para facilitar achar. Os nomes não
// podem ter vírgula (no banco elas ficam guardadas como texto separado por ", ", na ordem escolhida).
const U = require('./util');

const GROUPS = [
  {
    name: 'Público atendido',
    items: [
      'Bebês', 'Crianças', 'Adolescentes', 'Jovens adultos', 'Adultos', 'Idosos', 'Casais', 'Famílias', 'Mulheres', 'Homens',
      'Gestantes e puérperas', 'Pais e mães', 'Cuidadores', 'LGBTQIAPN+', 'Pessoas trans e não binárias', 'Pessoas com deficiência',
      'Pessoas neurodivergentes', 'Pessoas negras', 'Povos indígenas', 'Migrantes e refugiados', 'Estudantes', 'Universitários',
      'Profissionais da saúde', 'Executivos e líderes', 'Empreendedores', 'Atletas', 'Artistas', 'Militares e forças de segurança',
      'Grupos', 'Empresas e equipes', 'Atendimento em Libras', 'Atendimento em inglês', 'Atendimento em espanhol',
    ],
  },
  {
    name: 'Temas e demandas',
    items: [
      'Ansiedade', 'Depressão', 'Síndrome do pânico', 'Fobias', 'Fobia social', 'TOC (transtorno obsessivo-compulsivo)', 'Estresse', 'Burnout',
      'Estresse pós-traumático (TEPT)', 'Traumas', 'Luto', 'Luto gestacional e perinatal', 'Autoestima', 'Autoconhecimento', 'Relacionamentos',
      'Conflitos conjugais', 'Conflitos familiares', 'Separação e divórcio', 'Dependência emocional', 'Relacionamentos abusivos', 'Ciúmes',
      'Traição', 'Violência doméstica', 'Violência contra a mulher', 'Abuso sexual', 'Violência e abuso na infância', 'Assédio moral',
      'Bullying', 'TEA (transtorno do espectro autista)', 'TDAH', 'Dificuldades de aprendizagem', 'Dislexia', 'Discalculia', 'Disgrafia',
      'Altas habilidades e superdotação', 'Deficiência intelectual', 'Síndrome de Down', 'Atrasos no desenvolvimento', 'Atraso de fala e linguagem',
      'Seletividade alimentar', 'Desfralde e enurese', 'Birras e comportamento infantil', 'TOD (transtorno opositor desafiador)',
      'Transtornos de conduta', 'Transtorno bipolar', 'Esquizofrenia', 'Psicoses', 'Transtornos de personalidade', 'Transtorno de personalidade borderline',
      'Transtorno de personalidade narcisista', 'Transtornos alimentares', 'Anorexia', 'Bulimia', 'Compulsão alimentar', 'Obesidade',
      'Imagem corporal', 'Cirurgia bariátrica', 'Dependência química', 'Alcoolismo', 'Tabagismo', 'Jogos e apostas (bets)',
      'Uso excessivo de internet e celular', 'Autolesão', 'Prevenção do suicídio', 'Insônia e sono', 'Sexualidade', 'Disfunções sexuais',
      'Identidade de gênero', 'Orientação sexual', 'Questões raciais', 'Maternidade e paternidade', 'Depressão pós-parto', 'Infertilidade',
      'Reprodução assistida', 'Adoção', 'Orientação de pais', 'Orientação profissional e vocacional', 'Carreira e transição de carreira',
      'Aposentadoria', 'Desemprego', 'Saúde mental no trabalho', 'Liderança', 'Procrastinação', 'Foco e concentração', 'Ansiedade de desempenho',
      'Vestibular e concursos', 'Timidez', 'Habilidades sociais', 'Controle da raiva', 'Impulsividade', 'Solidão', 'Crises existenciais',
      'Espiritualidade', 'Mudanças e adaptação', 'Imigração', 'Envelhecimento', 'Menopausa', 'TPM e TDPM', 'Doenças crônicas', 'Dor crônica',
      'Fibromialgia', 'Câncer', 'Cuidados paliativos', 'HIV e ISTs', 'Doenças neurológicas', 'Demências e Alzheimer', 'Parkinson', 'AVC',
      'Epilepsia', 'Lesões cerebrais', 'Deficiência física', 'Psicossomática', 'Hipocondria (ansiedade de saúde)', 'Tricotilomania',
      'Tiques e síndrome de Tourette', 'Gagueira', 'Esporte e desempenho',
    ],
  },
  {
    name: 'Abordagens e métodos',
    items: [
      'Terapia cognitivo-comportamental (TCC)', 'Terapia do esquema', 'Terapia comportamental dialética (DBT)',
      'Terapia de aceitação e compromisso (ACT)', 'Análise do comportamento (ABA)', 'Terapia analítico-comportamental',
      'Terapia focada na compaixão', 'Terapia focada nas emoções', 'Terapia interpessoal', 'Terapia breve', 'Terapia narrativa',
      'Terapia sistêmica', 'Terapia familiar sistêmica', 'Terapia de casal', 'Terapia de grupo', 'Psicanálise', 'Psicanálise freudiana',
      'Psicanálise lacaniana', 'Psicanálise winnicottiana', 'Psicanálise kleiniana', 'Psicoterapia psicodinâmica',
      'Psicologia analítica (junguiana)', 'Gestalt-terapia', 'Abordagem centrada na pessoa', 'Psicologia humanista',
      'Fenomenologia e existencialismo', 'Logoterapia', 'Psicodrama', 'Análise bioenergética', 'Terapia reichiana', 'Mindfulness',
      'EMDR', 'Brainspotting', 'Somatic Experiencing', 'Hipnose clínica', 'Psicologia positiva', 'Ludoterapia', 'Arteterapia',
      'Musicoterapia', 'Treino de pais', 'Modelo Denver (ESDM)', 'TEACCH', 'PECS', 'Reabilitação neuropsicológica',
      'Estimulação cognitiva', 'Neurofeedback', 'Psicoeducação', 'Psicofarmacologia', 'Estimulação magnética transcraniana (EMT)',
      'Tratamento com escetamina', 'Mediação de conflitos',
    ],
  },
  {
    name: 'Áreas e especialidades',
    items: [
      'Psicologia clínica', 'Psicologia da saúde', 'Psicologia hospitalar', 'Psicologia escolar e educacional', 'Psicologia organizacional e do trabalho',
      'Psicologia jurídica', 'Psicologia do trânsito', 'Psicologia do esporte', 'Psicologia social e comunitária', 'Psicologia perinatal',
      'Psicologia do luto', 'Psico-oncologia', 'Psicogerontologia', 'Psicopedagogia', 'Psicomotricidade', 'Neuropsicologia',
      'Avaliação psicológica', 'Avaliação neuropsicológica', 'Psicodiagnóstico', 'Laudos e relatórios', 'Perícia psicológica',
      'Avaliação para cirurgia bariátrica', 'Avaliação para porte de arma', 'Avaliação para CNH', 'Emergências e desastres',
      'Sexologia', 'Terapia sexual', 'Psiquiatria geral', 'Psiquiatria da infância e adolescência', 'Psicogeriatria', 'Psiquiatria forense',
      'Psiquiatria perinatal', 'Psiquiatria das adições', 'Medicina do sono', 'Interconsulta psiquiátrica',
    ],
  },
];

// Portais Nutri e Fisio (versão 2.0): listas próprias. O Psi continua com a lista acima (GROUPS).
const NUTRI_GROUPS = [
  {
    name: 'Público atendido',
    items: ['Bebês e introdução alimentar', 'Crianças', 'Adolescentes', 'Adultos', 'Idosos', 'Gestantes', 'Lactantes', 'Atletas',
      'Veganos e vegetarianos', 'Famílias', 'Mulheres', 'Homens', 'Empresas e equipes'],
  },
  {
    name: 'Objetivos e demandas',
    items: ['Emagrecimento', 'Ganho de massa muscular', 'Reeducação alimentar', 'Comportamento alimentar', 'Compulsão alimentar',
      'Diabetes', 'Hipertensão', 'Colesterol e triglicerídeos', 'Doença renal', 'Saúde intestinal', 'Alergias alimentares',
      'Intolerância à lactose', 'Doença celíaca e sem glúten', 'SOP (síndrome dos ovários policísticos)', 'Menopausa',
      'Gestação e amamentação', 'Pré e pós-cirurgia bariátrica', 'Oncologia', 'TEA e seletividade alimentar', 'Esporte e performance',
      'Longevidade e envelhecimento saudável', 'Imunidade', 'Pele, cabelo e unhas', 'Fertilidade'],
  },
  {
    name: 'Abordagens',
    items: ['Nutrição comportamental', 'Comer intuitivo', 'Nutrição funcional', 'Nutrição esportiva', 'Nutrição clínica',
      'Nutrição materno-infantil', 'Fitoterapia', 'Low carb', 'Dieta mediterrânea', 'Plant-based', 'Nutrologia'],
  },
  {
    name: 'Culinária e hábitos',
    items: ['Marmitas saudáveis', 'Cozinha sem glúten', 'Cozinha vegana', 'Cozinha para crianças', 'Cardápio da semana',
      'Educação alimentar', 'Hábitos saudáveis'],
  },
];
const FISIO_GROUPS = [
  {
    name: 'Público atendido',
    items: ['Crianças', 'Adolescentes', 'Adultos', 'Idosos', 'Gestantes', 'Pós-parto', 'Atletas', 'Pessoas com deficiência',
      'Trabalhadores (ergonomia)', 'Iniciantes', 'Grupos e turmas'],
  },
  {
    name: 'Demandas',
    items: ['Dor lombar', 'Dor no pescoço', 'Hérnia de disco', 'Escoliose', 'Postura', 'Joelho', 'Ombro', 'Quadril', 'Pós-operatório',
      'Lesão esportiva', 'AVC', 'Parkinson', 'Fibromialgia', 'Artrose', 'Osteoporose', 'Assoalho pélvico e incontinência',
      'ATM (disfunção temporomandibular)', 'Respiratória', 'Cardiovascular', 'Linfedema', 'Condicionamento físico', 'Emagrecimento',
      'Flexibilidade', 'Equilíbrio e prevenção de quedas', 'Estresse e respiração', 'Sono'],
  },
  {
    name: 'Métodos',
    items: ['Pilates solo', 'Pilates em aparelhos', 'RPG', 'Osteopatia', 'Quiropraxia', 'Terapia manual', 'Dry needling', 'Acupuntura',
      'Kinesio taping', 'Hidroterapia', 'Liberação miofascial', 'Treinamento funcional', 'Musculação', 'Corrida', 'Hatha yoga',
      'Vinyasa yoga', 'Yin yoga', 'Yoga restaurativo', 'Meditação', 'Massagem relaxante', 'Drenagem linfática', 'Massagem desportiva'],
  },
  {
    name: 'Áreas da fisioterapia',
    items: ['Fisioterapia ortopédica', 'Fisioterapia esportiva', 'Fisioterapia neurológica', 'Fisioterapia pediátrica',
      'Fisioterapia respiratória', 'Fisioterapia cardiovascular', 'Fisioterapia pélvica', 'Fisioterapia geriátrica',
      'Fisioterapia dermatofuncional', 'Fisioterapia do trabalho', 'Atendimento em casa', 'Aulas em turma'],
  },
];
// Versão 3.4: médicos e dentistas
const MED_GROUPS = [
  {
    name: 'Público atendido',
    items: ['Bebês', 'Crianças', 'Adolescentes', 'Adultos', 'Idosos', 'Mulheres', 'Homens', 'Gestantes', 'Atletas', 'Pessoas com deficiência',
      'Pessoas trans e não binárias', 'Trabalhadores e empresas', 'Atendimento em Libras', 'Atendimento em inglês', 'Atendimento em espanhol'],
  },
  {
    name: 'Sintomas e doenças',
    items: ['Check-up', 'Hipertensão', 'Diabetes', 'Colesterol alto', 'Obesidade', 'Tireoide', 'Arritmia', 'Insuficiência cardíaca', 'Infarto (pós)',
      'Dor de cabeça e enxaqueca', 'Tontura e labirintite', 'Epilepsia', 'AVC', 'Parkinson', 'Alzheimer e demências', 'Dor nas costas', 'Hérnia de disco',
      'Dor no joelho', 'Dor no ombro', 'Dor no quadril', 'Artrose', 'Artrite reumatoide', 'Osteoporose', 'Fibromialgia', 'Gota', 'Lúpus', 'Fraturas',
      'Lesões esportivas', 'Tendinite', 'Asma', 'Bronquite e DPOC', 'Rinite e sinusite', 'Alergias', 'Refluxo e gastrite', 'Intestino irritável',
      'Doença inflamatória intestinal', 'Hemorroidas', 'Fígado e vesícula', 'Doença renal', 'Pedra nos rins', 'Infecção urinária', 'Próstata',
      'Disfunção erétil', 'Infertilidade', 'Menopausa', 'Endometriose', 'Mioma', 'SOP (síndrome dos ovários policísticos)', 'Pré-natal',
      'Planejamento familiar', 'Anticoncepção', 'Acne', 'Queda de cabelo', 'Manchas na pele', 'Psoríase', 'Dermatite', 'Câncer de pele',
      'Varizes', 'Trombose', 'Anemia', 'Câncer', 'Câncer de mama', 'HIV e ISTs', 'Infecções', 'Vacinação', 'Doenças da visão', 'Catarata',
      'Glaucoma', 'Ouvido e audição', 'Ronco e apneia do sono', 'Insônia e sono', 'Dor crônica', 'Cuidados paliativos', 'Saúde do idoso',
      'Saúde da mulher', 'Saúde do homem', 'Puericultura (acompanhamento do bebê)', 'Doenças genéticas e raras'],
  },
  {
    name: 'Procedimentos e exames',
    items: ['Consulta online', 'Renovação de receitas', 'Atestados e laudos', 'Pequenas cirurgias', 'Cirurgia por vídeo (laparoscopia)',
      'Cirurgia robótica', 'Infiltração', 'Ultrassom', 'Eletrocardiograma', 'Ecocardiograma', 'Holter e MAPA', 'Teste ergométrico', 'Endoscopia',
      'Colonoscopia', 'Papanicolau e colposcopia', 'Biópsia', 'Botox e preenchimento', 'Peeling e laser', 'Cirurgia plástica estética',
      'Cirurgia plástica reparadora', 'Cirurgia bariátrica', 'Cirurgia de catarata', 'Cirurgia refrativa (grau)', 'Exame admissional e periódico',
      'Exame para CNH', 'Perícia médica', 'Acupuntura', 'Medicina esportiva', 'Medicina do sono', 'Medicina da dor', 'Telemedicina'],
  },
  {
    name: 'Áreas de atuação',
    items: ['Cirurgia do joelho', 'Cirurgia do ombro', 'Cirurgia de coluna', 'Cirurgia do quadril', 'Cirurgia do pé e tornozelo', 'Ortopedia pediátrica',
      'Traumatologia esportiva', 'Cardiologia pediátrica', 'Eletrofisiologia', 'Hemodinâmica', 'Neonatologia', 'Neuropediatria', 'Endocrinologia pediátrica',
      'Medicina fetal', 'Reprodução humana', 'Uroginecologia', 'Oncologia pediátrica', 'Hepatologia', 'Dermatologia estética', 'Tricologia (cabelo)',
      'Retina', 'Córnea', 'Estrabismo', 'Otoneurologia', 'Rinologia', 'Medicina intensiva', 'Nutrologia', 'Medicina preventiva'],
  },
];
const ODONTO_GROUPS = [
  {
    name: 'Público atendido',
    items: ['Bebês', 'Crianças', 'Adolescentes', 'Adultos', 'Idosos', 'Gestantes', 'Pessoas com deficiência', 'Pessoas neurodivergentes',
      'Atletas', 'Pacientes com medo de dentista', 'Atendimento em casa'],
  },
  {
    name: 'Tratamentos',
    items: ['Limpeza e prevenção', 'Restauração', 'Canal (endodontia)', 'Extração', 'Extração de siso', 'Implante dentário', 'Prótese fixa',
      'Prótese removível e dentadura', 'Protocolo sobre implantes', 'Aparelho ortodôntico fixo', 'Alinhadores invisíveis', 'Aparelho autoligado',
      'Ortodontia infantil', 'Tratamento de gengiva', 'Enxerto ósseo', 'Cirurgia ortognática', 'Placa para bruxismo', 'Urgência odontológica',
      'Sedação consciente', 'Laserterapia'],
  },
  {
    name: 'Estética do sorriso',
    items: ['Clareamento dental', 'Facetas e lentes de contato dental', 'Resinas estéticas', 'Coroas de porcelana', 'Gengivoplastia',
      'Design do sorriso', 'Harmonização orofacial', 'Toxina botulínica', 'Preenchimento facial', 'Bichectomia'],
  },
  {
    name: 'Problemas e demandas',
    items: ['Cárie', 'Dor de dente', 'Sensibilidade nos dentes', 'Sangramento na gengiva', 'Mau hálito', 'Dentes tortos', 'Mordida cruzada',
      'Bruxismo (ranger os dentes)', 'DTM e dor na ATM', 'Ronco e apneia (aparelho intraoral)', 'Dente quebrado', 'Perda de dentes',
      'Feridas e aftas na boca', 'Câncer de boca (prevenção)', 'Trauma dental no esporte'],
  },
];
const BY_PORTAL = { psi: GROUPS, nutri: NUTRI_GROUPS, fisio: FISIO_GROUPS, med: MED_GROUPS, odonto: ODONTO_GROUPS };

const ALL = [...new Set([GROUPS, NUTRI_GROUPS, FISIO_GROUPS, MED_GROUPS, ODONTO_GROUPS].flatMap((gs) => gs.flatMap((g) => g.items)))];
const BY_NORM = new Map(ALL.map((s) => [U.norm(s), s]));

// Texto guardado -> lista (aceita o formato antigo, que era texto livre separado por vírgula)
function toList(text) {
  return String(text || '').split(',').map((s) => s.trim()).filter(Boolean);
}

// O que veio do formulário (lista, JSON ou texto com vírgula) -> lista válida, sem repetir, na ordem.
// Vale item da lista oficial ou algo que o profissional já tinha salvo antes (texto livre antigo).
function parse(input, previous = '') {
  let arr = input;
  if (typeof arr === 'string') {
    try { arr = arr.trim().startsWith('[') ? JSON.parse(arr) : toList(arr); } catch { arr = toList(arr); }
  }
  if (!Array.isArray(arr)) arr = [];
  const old = new Map(toList(previous).map((s) => [U.norm(s), s]));
  const out = [];
  const seen = new Set();
  for (const raw of arr) {
    const k = U.norm(String(raw || ''));
    const name = BY_NORM.get(k) || old.get(k);
    if (!name || seen.has(k)) continue;
    seen.add(k);
    out.push(name);
  }
  if (!out.length) throw new U.HttpError(400, 'Escolha pelo menos uma especialidade.');
  return out;
}

module.exports = { GROUPS, BY_PORTAL, ALL, toList, parse, store: (list) => list.join(', ') };
