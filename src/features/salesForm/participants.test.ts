import { describe, expect, it } from 'vitest'
import { needsCheck, readParticipants } from './participants'

// All people are made up. This repository is public.
const read = (list: string) => { const people = readParticipants(list); return { names: people.map((person) => person.name), check: needsCheck(list, people) } }

describe('list of participants', () => {
  it('reads participant lines', () => {
    expect(readParticipants('1. Juan Dela Cruz - juan@sample.example\n2) Maria, Santos; MARIA@sample.example\n• Pedro\tReyes\npedro@sample.example\n\n')).toEqual([
      { name: 'Juan Dela Cruz', email: 'juan@sample.example' }, { name: 'Maria Santos', email: 'maria@sample.example' }, { name: 'Pedro Reyes', email: 'pedro@sample.example' }])
    expect(readParticipants('noname@sample.example')).toEqual([{ name: '', email: 'noname@sample.example' }])
    expect(readParticipants('')).toEqual([])
  })
  it('reads a list pasted from a sheet, and names that stand on one line', () => {
    const two = [{ name: 'Juan Dela Cruz', email: 'juan@sample.example' }, { name: 'Maria Santos', email: 'maria@sample.example' }]
    expect(readParticipants('No.\tName\tEmail\n1\tJuan Dela Cruz\tjuan@sample.example\n2\tMaria Santos\tmaria@sample.example')).toEqual(two)
    expect(readParticipants('First Name, Last Name, Email\n(1) Juan, Dela Cruz, juan@sample.example\n#2 Maria Santos/maria@sample.example.')).toEqual(two)
    expect(readParticipants('Juan Dela Cruz; Maria Santos')).toEqual(two.map((person) => ({ ...person, email: '' })))
    expect(readParticipants('Juan Dela Cruz, juan@sample.example or juan2@sample.example\nMaria Santos – maria@sample.example')).toEqual(two)
    const three = [{ name: 'Ana Santos', email: 'ana2.s@sample.example' }, { name: 'Bea Lim', email: '' }, { name: 'Carlo Reyes', email: 'carlo@sample.example' }]
    expect(readParticipants('1. Ana Santos, ana2.s@sample.example 2. Bea Lim 3. Carlo Reyes, carlo@sample.example')).toEqual(three)
    expect(readParticipants('1 Ana Santos ana2.s@sample.example 2 Bea Lim 3 Carlo Reyes carlo@sample.example')).toEqual(three)
    expect(readParticipants('(1) Ana Santos ana2.s@sample.example (2) Bea Lim (3) Carlo Reyes carlo@sample.example')).toEqual(three)
    expect(readParticipants('Names: 1.Ana Santos ana2.s@sample.example 2.Bea Lim 3.Carlo Reyes carlo@sample.example')).toEqual(three)
    expect(readParticipants('• Ana Santos ana2.s@sample.example • Bea Lim • Carlo Reyes carlo@sample.example')).toEqual(three)
    expect(readParticipants('- Ana Santos ana2.s@sample.example - Bea Lim - Carlo Reyes carlo@sample.example')).toEqual(three)
    expect(readParticipants(Array.from({ length: 12 }, (_, index) => `${index + 1}. Person ${'ABCDEFGHIJKL'[index]}`).join(' '))).toHaveLength(12)
    const names = three.map((person) => ({ ...person, email: '' }))
    for (const list of ['1.) Ana Santos 2.) Bea Lim 3.) Carlo Reyes', '1- Ana Santos 2- Bea Lim 3- Carlo Reyes', '1: Ana Santos 2: Bea Lim 3: Carlo Reyes', 'Participants 1. Ana Santos 2. Bea Lim 3. Carlo Reyes',
      '3 pax: 1. Ana Santos 2. Bea Lim 3. Carlo Reyes', '1. Ana Santos\n2. Bea Lim\n3. Carlo Reyes\nTotal: 3 pax\nThank you']) expect(readParticipants(list)).toEqual(names)
    // People who share one address, and phone numbers behind an address.
    expect(readParticipants('Ana Santos, hr@sample.example Bea Lim, hr@sample.example')).toEqual(names.slice(0, 2).map((person) => ({ ...person, email: 'hr@sample.example' })))
    expect(readParticipants('Ana Santos, ana@sample.example, 09171234567 Bea Lim, bea@sample.example, +63 917 123 4567')).toEqual([{ name: 'Ana Santos', email: 'ana@sample.example' }, { name: 'Bea Lim', email: 'bea@sample.example' }])
    expect(readParticipants('• Ana Santos - Manager • Bea Lim - Engineer')).toHaveLength(2)
    // A number that does not run on belongs to the text.
    expect(readParticipants('1. Ana Santos, Plant 4. North 2. Bea Lim')).toEqual([{ name: 'Ana Santos Plant 4. North', email: '' }, { name: 'Bea Lim', email: '' }])
    // Real parts of a name and of an address stay.
    expect(readParticipants('Ana Santos-Reyes, Jr., santos-reyes@sample.example')).toEqual([{ name: 'Ana Santos-Reyes Jr.', email: 'santos-reyes@sample.example' }])
  })

  it('leaves out what is no name: phone numbers, labels and joining words', () => {
    for (const list of [
      '1. Ana Santos Mobile: 0917 123 4567 2. Bea Lim CP No. 0918 123 4567', '1. First Name: Ana Last Name: Santos 2. First Name: Bea Last Name: Lim', 'Participant Name: Ana Santos Email add: ana@sample.example Participant Name: Bea Lim Email: bea@sample.example',
      'Ana Santos, ana@sample.example and Bea Lim, bea@sample.example', '1. Ana Santos, and 2. Bea Lim', '· Ana Santos\n· Bea Lim', 'List of Participants:\n1. Ana Santos\n2. Bea Lim\nTotal: 2 pax', 'Please register the following: 1. Ana Santos 2. Bea Lim',
    ]) expect([list, read(list)]).toEqual([list, { names: ['Ana Santos', 'Bea Lim'], check: false }])
    expect(read('1. Dela Cruz, Juan M. 2. Santos, Maria P.')).toEqual({ names: ['Juan M. Dela Cruz', 'Maria P. Santos'], check: false })
  })
  it('keeps real long names without a question', () => {
    for (const names of [['Engr. Juan Carlos P. Dela Cruz', 'Bea Lim'], ['Ma. Luisa B. De La Cruz', 'Jose Antonio M. Delos Santos Jr.'], ['JUAN MIGUEL PEÑA III', 'NIÑO DE GUZMAN'], ['ana santos', 'bea lim'], ['Ana "Annie" Santos', 'Sam Santos-Uy']]) {
      expect(read(names.map((name, index) => `${index + 1}. ${name}`).join(' '))).toEqual({ names, check: false })
    }
    expect(read('Engr. Juan Carlos P. Dela Cruz')).toEqual({ names: ['Engr. Juan Carlos P. Dela Cruz'], check: false })
  })
  it('asks a person when the list holds something else', () => {
    for (const list of [
      'See attached list', 'SEE ATTACHED', 'Myself', '10 pax only', '2 batches', '1. Ana Santos 2. Bea Lim ***nothing follows***', '1. Ana Santos 2. Bea Lim Thank you', '1. Ana Santos 2. Bea Lim 3. TBA', '5 pax: 1. Ana Santos 2. Bea Lim', '1. Ana Santos\n2. Bea Lim\nTotal: 5 pax',
      'Ana Santos/Bea Lim', '1. Ana Santos and Bea Lim 2. Carlo Reyes', 'Ana, Bea, Carlo', '1. Ana Santos, Bea Lim 2. Carlo Reyes, Dina Cruz', '1. Ana Santos, ana@sample 2. Bea Lim, bea@sample.example', '1 Ana Santos QA Manager 2 Bea Lim HR Officer', '1. Ana Santos- Manager 2. Bea Lim- Engineer',
      'No. Name Department 1 Ana Santos Production 2 Bea Lim Quality', 'No. Last Name First Name 1 Santos Ana 2 Lim Bea', 'Production: 1. Ana Santos 2. Bea Lim Quality: 3. Carlo Reyes',
    ]) expect([list, read(list).check]).toEqual([list, true])
    // An address with its own number is another person. The alert reader asks for the name.
    expect(read('1. Ana Santos 2. bea@sample.example').names).toEqual(['Ana Santos', ''])
    // A person in front of the numbers stays in the list.
    expect(read('Team leader Ana Santos, members: 1. Bea Lim 2. Carlo Reyes')).toEqual({ names: ['Team leader Ana Santos members', 'Bea Lim', 'Carlo Reyes'], check: true })
  })
})
