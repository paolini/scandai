import getSessionUser from '@/lib/getSessionUser'
import type { NextApiRequest, NextApiResponse } from 'next'
import child_process from 'child_process'
import fs from 'fs'
import util from 'util'
import { stat } from 'fs/promises' 
import { pipeline } from 'stream'

const exec = util.promisify(child_process.exec)
const mkdtemp = util.promisify(fs.mkdtemp)

const MONGODB_URI = process.env.MONGODB_URI

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
    const user = await getSessionUser(req)
    if (!user) return res.status(401).json({error: 'not authenticated'})
    if (!user.isAdmin || !user.isSuper) return res.status(403).json({error: 'not authorized'})

    const tempDir = await mkdtemp('/tmp/backup-')
    const filename = `${new Date().toISOString().substring(0,16)}-scandai-mongodb.dump`
    const tempFile = `${tempDir}/${filename}`
  
    console.log('### backup', `${tempFile}`, JSON.stringify(req.body))

    try {
        const command = await exec(`mongodump --archive ${MONGODB_URI} > ${tempFile}`)
        const s = await stat(tempFile);
        
        res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': s.size,
            'Content-Disposition': `attachment; filename=${filename}`
        })
        
        pipeline(fs.createReadStream(tempFile), res, err => {
            if (err) console.log(`backup stream error: ${err}`)
            removeTempDir(tempDir)
        })
    } catch (error) {
        console.log(`dump error: ${error}`)
        removeTempDir(tempDir)
        return res.status(400).json({ error })
    }
}

function removeTempDir(dir: string) {
    fs.rm(dir, { recursive: true, force: true }, err => {
        if (err) console.log(`backup cleanup error: ${err}`)
    })
}
