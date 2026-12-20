import { Context } from './types'
import { getConfigCollection } from '@/lib/mongodb'
import { ObjectIdType, JSONType } from './types'
import stats from './resolvers/stats'
import {polls, poll, newPoll, deletePoll, openPoll, closePoll, pollCreateAdminSecret, pollRemoveAdminSecret, pollsRemoveAdminSecrets } from './resolvers/polls'
import {translations, postTranslation} from './resolvers/translations'
import submit from './resolvers/submit'
import {users, profile, setProfile, newUser, patchUser, deleteUser} from './resolvers/users'
import { Resolvers, PollResolvers, SchoolResolvers } from '@/generated/graphql'
import {schools,school,newSchool,patchSchool,schoolCreateSecret,schoolRemoveSecret} from './resolvers/schools'
import {dict,addDict} from './resolvers/dict'
import {entry, entries, deleteEntry} from './resolvers/entry'
import { sharedReport, sharedReports, createSharedReport, revokeSharedReport } from './resolvers/sharedReports'

// Secrets grant access without authentication: only those who manage
// the poll or the school may read them.
const pollResolvers: Pick<PollResolvers<Context>, 'adminSecret'> = {
  adminSecret: (parent: any, _args, { user }) => {
    if (!user) return null
    // createdBy is an ObjectId or, after POLL_PIPELINE, a user document
    const ownerId = parent.createdBy?._id ?? parent.createdBy
    const isOwner = !!ownerId && user._id.equals(ownerId)
    return (user.isAdmin || isOwner) ? parent.adminSecret ?? null : null
  },
}

const schoolResolvers: Pick<SchoolResolvers<Context>, 'reportSecret'> = {
  reportSecret: (parent, _args, { user }) =>
    user?.isAdmin ? parent.reportSecret ?? null : null,
}

export const resolvers = {
  ObjectId: ObjectIdType,
  JSON: JSONType,

  Query: {
    sharedReport,
    sharedReports,
    hello: async (_parent: any, _args: any, context: Context) => {
      return "Hello world!"
    },

    config: async () => {
      const collection = await getConfigCollection()
      const config = await collection.findOne({})
      if (!config) throw Error("config not found")
      return config
    },

    profile,

    polls,
    poll,
    stats,
    users,
    schools,
    school,
    dict,
    translations,
    entries,
    entry,
  },

  Mutation: {
    createSharedReport,
    revokeSharedReport,
    submit,

    setProfile,
    newUser,
    patchUser,
    deleteUser,

    newPoll,
    deletePoll,
    openPoll,
    closePoll,
    pollCreateAdminSecret,
    pollRemoveAdminSecret,
    pollsRemoveAdminSecrets,

    newSchool,
    patchSchool,
    schoolCreateSecret,
    schoolRemoveSecret,

    addDict,

    postTranslation,

    deleteEntry,
  },

  // codegen's avoidOptionals requires every field: assert the partial maps
  Poll: pollResolvers as Partial<PollResolvers<Context>> as PollResolvers<Context>,
  School: schoolResolvers as Partial<SchoolResolvers<Context>> as SchoolResolvers<Context>,

  Account: {
    provider: (parent: any) => parent.provider || null,
    __resolveType: (obj: any) => {
      if (obj.provider) {
        return 'Account'
      }
      return null
    }
  },
} satisfies Partial<Resolvers<Context>>
