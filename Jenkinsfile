pipeline {
  agent { label 'docker-agent' }

  options {
    disableConcurrentBuilds()
    buildDiscarder(logRotator(numToKeepStr: '20'))
  }

  environment {
    GHCR_USER = '6sense-technologies'
    GHCR_REPO = 'software-factory'
    DEPLOY_SSH = 'jenkins-deploy@95.216.144.222'
    // test -> Preview, main/master -> Production.
    DEPLOY_URL_PROD = 'https://factory.6sensehq.com'
    DEPLOY_URL_TEST = ''
    INFISICAL_SECRET_PATH = '/software-factory'
    IMAGE_TAG = 'pending'
  }

  stages {
    stage('Init') {
      steps {
        script {
          env.BRANCH_NAME = resolveBranchName()
          def sha = env.GIT_COMMIT?.trim() ? env.GIT_COMMIT.take(7) : 'nosha'
          env.IMAGE_TAG = "${env.BRANCH_NAME}-${env.BUILD_NUMBER}-${sha}".toLowerCase()
          if (isDeployableBranch()) {
            def deployUrl = (env.BRANCH_NAME == 'test') ? env.DEPLOY_URL_TEST?.trim() : env.DEPLOY_URL_PROD?.trim()
            if (!deployUrl) {
              error('Set DEPLOY_URL_PROD and DEPLOY_URL_TEST in the Jenkinsfile before deploying.')
            }
            env.DEPLOY_URL = deployUrl
          }
          echo "Resolved branch: ${env.BRANCH_NAME}, image tag: ${env.IMAGE_TAG}"
        }
      }
    }

    stage('📦 Checkout Source Code') {
      when {
        expression { isDeployableBranch() }
      }
      steps {
        script {
          def repo = getRepoFromGitUrl()
          env.DEPLOYMENT_ID = createAndUpdateGitHubDeployment(
            repo,
            env.GIT_COMMIT,
            env.BRANCH_NAME,
            (env.BRANCH_NAME == 'test') ? 'Preview' : 'Production',
            env.DEPLOY_URL,
          )
        }
        checkout scm
      }
    }

    stage('🔨 Build Docker Image') {
      when {
        expression { isDeployableBranch() }
      }
      steps {
        sh "docker build -t ghcr.io/${GHCR_USER}/${GHCR_REPO}:${env.IMAGE_TAG} ."
      }
    }

    stage('📤 Push to GHCR') {
      when {
        expression { isDeployableBranch() }
      }
      steps {
        script {
          def repo = getRepoFromGitUrl()
          updateGitHubDeploymentStatus(
            repo,
            env.BUILD_URL,
            env.DEPLOYMENT_ID,
            'in_progress',
            (env.BRANCH_NAME == 'test') ? 'Preview' : 'Production',
            env.DEPLOY_URL,
          )
        }
        withCredentials([usernamePassword(credentialsId: 'github-pat-6sensehq', usernameVariable: 'GITHUB_USER', passwordVariable: 'GITHUB_PAT')]) {
          sh """
            echo \$GITHUB_PAT | docker login ghcr.io -u \$GITHUB_USER --password-stdin
            docker push ghcr.io/${GHCR_USER}/${GHCR_REPO}:${env.IMAGE_TAG}
            docker image prune -f
          """
        }
      }
    }

    stage('🚀 Deploy to Server') {
      when {
        expression { isDeployableBranch() }
      }
      steps {
        script {
          def infisicalEnv = (env.BRANCH_NAME == 'test') ? 'dev' : 'prod'
          def deployDir = (env.BRANCH_NAME == 'test') ? 'software-factory-test' : 'software-factory-prod'
          def repo = getRepoFromGitUrl()

          updateGitHubDeploymentStatus(
            repo,
            env.BUILD_URL,
            env.DEPLOYMENT_ID,
            'in_progress',
            (env.BRANCH_NAME == 'test') ? 'Preview' : 'Production',
            env.DEPLOY_URL,
          )
          env.DEPLOYMENT_RAN = 'true'

          withInfisical(configuration: [
            infisicalCredentialId: '6835f2d1ccea8e1cb5ed81e2',
            infisicalEnvironmentSlug: infisicalEnv,
            infisicalProjectSlug: 'ops4-team-znzd',
            infisicalUrl: 'https://infisical.6sensehq.com'
          ],
          infisicalSecrets: [
            infisicalSecret(
              includeImports: true,
              path: env.INFISICAL_SECRET_PATH,
              secretValues: [
                [infisicalKey: 'HOST_PORT'],
                [infisicalKey: 'DATABASE_URL'],
                [infisicalKey: 'REDIS_URL'],
                [infisicalKey: 'ADMIN_API_TOKEN'],
                [infisicalKey: 'FRONTEND_ORIGIN'],
                [infisicalKey: 'OPENAI_API_KEY'],
                [infisicalKey: 'LLM_MODEL_STRONG'],
                [infisicalKey: 'LLM_MODEL_CHEAP'],
                [infisicalKey: 'JIRA_BASE_URL'],
                [infisicalKey: 'JIRA_BOT_EMAIL'],
                [infisicalKey: 'JIRA_API_TOKEN'],
                [infisicalKey: 'JIRA_BOT_ACCOUNT_ID'],
                [infisicalKey: 'JIRA_WEBHOOK_SECRET'],
                [infisicalKey: 'GITHUB_AUTH_MODE'],
                [infisicalKey: 'GITHUB_PAT'],
                [infisicalKey: 'GITHUB_WEBHOOK_SECRET'],
              ]
            )
          ]) {
            requireSecret('HOST_PORT', env.HOST_PORT)
            requireSecret('DATABASE_URL', env.DATABASE_URL)
            requireSecret('REDIS_URL', env.REDIS_URL)
            requireSecret('ADMIN_API_TOKEN', env.ADMIN_API_TOKEN)
            requireSecret('FRONTEND_ORIGIN', env.FRONTEND_ORIGIN)
            requireSecret('OPENAI_API_KEY', env.OPENAI_API_KEY)
            requireSecret('LLM_MODEL_STRONG', env.LLM_MODEL_STRONG)
            requireSecret('LLM_MODEL_CHEAP', env.LLM_MODEL_CHEAP)
            requireSecret('JIRA_BASE_URL', env.JIRA_BASE_URL)
            requireSecret('JIRA_BOT_EMAIL', env.JIRA_BOT_EMAIL)
            requireSecret('JIRA_API_TOKEN', env.JIRA_API_TOKEN)
            requireSecret('JIRA_BOT_ACCOUNT_ID', env.JIRA_BOT_ACCOUNT_ID)
            requireSecret('JIRA_WEBHOOK_SECRET', env.JIRA_WEBHOOK_SECRET)
            requireSecret('GITHUB_AUTH_MODE', env.GITHUB_AUTH_MODE)
            requireSecret('GITHUB_WEBHOOK_SECRET', env.GITHUB_WEBHOOK_SECRET)

            def databaseUrl = env.DATABASE_URL.toString().trim()
            def redisUrl = env.REDIS_URL.toString().trim()
            rejectLoopback('DATABASE_URL', databaseUrl)
            rejectLoopback('REDIS_URL', redisUrl)
            if (env.ADMIN_API_TOKEN.toString().trim().length() < 16) {
              error('ADMIN_API_TOKEN must be at least 16 characters.')
            }
            if (env.JIRA_WEBHOOK_SECRET.toString().trim().length() < 8) {
              error('JIRA_WEBHOOK_SECRET must be at least 8 characters.')
            }
            def githubMode = env.GITHUB_AUTH_MODE.toString().trim()
            if (githubMode != 'pat') {
              error('GITHUB_AUTH_MODE must be pat for this pipeline. GitHub App keys are not written into .env yet.')
            }
            requireSecret('GITHUB_PAT', env.GITHUB_PAT)

            env.FACTORY_HOST_PORT = env.HOST_PORT.toString().trim()
            def adminToken = env.ADMIN_API_TOKEN.toString().trim()
            def frontendOrigin = env.FRONTEND_ORIGIN.toString().trim()
            def openaiKey = env.OPENAI_API_KEY.toString().trim()
            def modelStrong = env.LLM_MODEL_STRONG.toString().trim()
            def modelCheap = env.LLM_MODEL_CHEAP.toString().trim()
            def jiraBaseUrl = env.JIRA_BASE_URL.toString().trim()
            def jiraEmail = env.JIRA_BOT_EMAIL.toString().trim()
            def jiraToken = env.JIRA_API_TOKEN.toString().trim()
            def jiraAccount = env.JIRA_BOT_ACCOUNT_ID.toString().trim()
            def jiraWebhook = env.JIRA_WEBHOOK_SECRET.toString().trim()
            def factoryGithubPat = env.GITHUB_PAT.toString().trim()
            def githubWebhook = env.GITHUB_WEBHOOK_SECRET.toString().trim()

            withCredentials([usernamePassword(credentialsId: 'github-pat-6sensehq', usernameVariable: 'GITHUB_USER', passwordVariable: 'GITHUB_PAT')]) {
              writeFile file: '.env', text: """\
GHCR_USER=${env.GHCR_USER}
GHCR_REPO=${env.GHCR_REPO}
IMAGE_TAG=${env.IMAGE_TAG}
CONTAINER_NAME=${deployDir}
HOST_PORT=${env.FACTORY_HOST_PORT}
PODMAN_SOCKET=/run/podman/podman.sock
NODE_ENV=production
HOST=0.0.0.0
PORT=3000
PUBLIC_BASE_URL=${env.DEPLOY_URL}
FRONTEND_ORIGIN=${frontendOrigin}
DATABASE_URL=${databaseUrl}
REDIS_URL=${redisUrl}
ARTIFACT_DIR=/srv/factory/artifacts
ADMIN_API_TOKEN=${adminToken}
LLM_PROVIDER=openai
OPENAI_API_KEY=${openaiKey}
LLM_MODEL_STRONG=${modelStrong}
LLM_MODEL_CHEAP=${modelCheap}
JIRA_BASE_URL=${jiraBaseUrl}
JIRA_AUTH_MODE=basic
JIRA_BOT_EMAIL=${jiraEmail}
JIRA_API_TOKEN=${jiraToken}
JIRA_BOT_ACCOUNT_ID=${jiraAccount}
JIRA_WEBHOOK_SECRET=${jiraWebhook}
GITHUB_AUTH_MODE=pat
GITHUB_PAT=${factoryGithubPat}
GITHUB_WEBHOOK_SECRET=${githubWebhook}
PROJECTS_FILE=config/projects.yaml
PRICING_FILE=config/pricing.yaml
"""

              sshagent(credentials: ['ssh-6sensehq']) {
                sh """
                  ssh -o StrictHostKeyChecking=no ${env.DEPLOY_SSH} "mkdir -p ~/${deployDir}/sandbox"
                  scp -o StrictHostKeyChecking=no docker-compose.yml ${env.DEPLOY_SSH}:~/${deployDir}/docker-compose.yml
                  scp -o StrictHostKeyChecking=no .env ${env.DEPLOY_SSH}:~/${deployDir}/.env
                  scp -o StrictHostKeyChecking=no scripts/bootstrap-vps.sh ${env.DEPLOY_SSH}:~/${deployDir}/bootstrap-vps.sh
                  scp -o StrictHostKeyChecking=no images/sandbox/Containerfile ${env.DEPLOY_SSH}:~/${deployDir}/sandbox/Containerfile

                  ssh -o StrictHostKeyChecking=no ${env.DEPLOY_SSH} "chmod +x ~/${deployDir}/bootstrap-vps.sh && ~/${deployDir}/bootstrap-vps.sh ~/${deployDir}/sandbox"

                  ssh -o StrictHostKeyChecking=no ${env.DEPLOY_SSH} '
                    cd ~/${deployDir} &&
                    echo "$GITHUB_PAT" | docker login ghcr.io -u "$GITHUB_USER" --password-stdin &&
                    docker compose pull &&
                    docker compose up -d --remove-orphans --force-recreate
                  '
                """
              }
            }
          }
        }
      }
    }
  }

  post {
    always {
      sh 'rm -f .env'
    }
    success {
      script {
        if (env.DEPLOYMENT_ID?.trim()) {
          def repo = getRepoFromGitUrl()
          updateGitHubDeploymentStatus(
            repo,
            env.BUILD_URL,
            env.DEPLOYMENT_ID,
            'success',
            (env.BRANCH_NAME == 'test') ? 'Preview' : 'Production',
            env.DEPLOY_URL,
          )
        }
        if (env.DEPLOYMENT_RAN == 'true') {
          try {
            waitForFactory()
          } catch (err) {
            slackSend channel: '#ops4', message: "Build failed - ${env.JOB_NAME} ${env.BUILD_NUMBER} (<${env.BUILD_URL}|Open>)"
            throw err
          }
          slackSend channel: '#ops4', message: "Build deployed successfully - ${env.JOB_NAME}/${env.GIT_BRANCH} ${env.BUILD_NUMBER} (<${env.BUILD_URL}|Open>)"
        }
      }
    }
    failure {
      script {
        if (env.DEPLOYMENT_ID?.trim()) {
          def repo = getRepoFromGitUrl()
          updateGitHubDeploymentStatus(
            repo,
            env.BUILD_URL,
            env.DEPLOYMENT_ID,
            'failure',
            (env.BRANCH_NAME == 'test') ? 'Preview' : 'Production',
            env.DEPLOY_URL,
          )
        }
        if (env.DEPLOYMENT_RAN == 'true' || isDeployableBranch()) {
          slackSend channel: '#ops4', message: "Build failed - ${env.JOB_NAME} ${env.BUILD_NUMBER} (<${env.BUILD_URL}|Open>)"
        }
      }
    }
  }
}

def resolveBranchName() {
  def branch = env.BRANCH_NAME?.trim()
  if (branch && branch != 'HEAD') {
    return branch
  }

  def gitBranch = env.GIT_BRANCH?.trim()
  if (gitBranch) {
    return gitBranch.replaceFirst(/^origin\//, '')
  }

  def fromGit = sh(
    script: "git branch -r --contains HEAD 2>/dev/null | sed -n 's|^  origin/||p' | head -1",
    returnStdout: true
  ).trim()

  return fromGit ?: 'main'
}

def isDeployableBranch() {
  def branch = env.BRANCH_NAME?.trim() ?: resolveBranchName()
  return branch in ['main', 'master', 'test']
}

def requireSecret(String name, Object value) {
  if (!value?.toString()?.trim()) {
    error("${name} is empty in Infisical (${env.INFISICAL_SECRET_PATH}).")
  }
}

def rejectLoopback(String name, String url) {
  if (url.contains('://localhost') || url.contains('://127.0.0.1') || url.contains('@localhost') || url.contains('@127.0.0.1')) {
    error("${name} points at localhost. Use a host the factory container can reach, such as host.docker.internal for a database on the VPS.")
  }
}

def getRepoFromGitUrl() {
  def url = env.GIT_URL
  if (!url || url.trim() == '') {
    url = sh(script: "git config --get remote.origin.url", returnStdout: true).trim()
  }
  if (url.startsWith('git@github.com:')) {
    return url.replace('git@github.com:', '').replace('.git', '')
  } else if (url.startsWith('https://github.com/')) {
    return url.replace('https://github.com/', '').replace('.git', '')
  } else {
    error("Unknown Git URL format: ${url}")
  }
}

def createAndUpdateGitHubDeployment(String repo, String ref, String branch, String deployEnv, String deployUrl) {
  withCredentials([usernamePassword(credentialsId: 'github-pat-6sensehq', usernameVariable: 'GH_USER', passwordVariable: 'GITHUB_PAT')]) {
    withEnv(["TOKEN=${GITHUB_PAT}"]) {
      def description = "Deployed from Jenkins pipeline for branch ${branch}"
      def rawResponse = sh(
        script: """
          curl -s -X POST \\
            -H 'Authorization: token $TOKEN' \\
            -H 'Accept: application/vnd.github+json' \\
            https://api.github.com/repos/${repo}/deployments \\
            -d '{
              "ref": "${ref}",
              "task": "deploy",
              "auto_merge": false,
              "required_contexts": [],
              "description": "${description}",
              "environment": "${deployEnv}",
              "environment_url": "${deployUrl}",
              "sha": "${ref}"
            }'
        """,
        returnStdout: true
      ).trim()

      def deploymentId = sh(
        script: """
          echo '${rawResponse}' | grep -Eo '"id":[ ]*[0-9]+' | head -n1 | cut -d':' -f2
        """,
        returnStdout: true
      ).trim()

      if (!deploymentId || deploymentId == 'null') {
        error('Failed to extract deployment ID')
      }

      return deploymentId
    }
  }
}

def updateGitHubDeploymentStatus(String repo, String logUrl, String deploymentId, String status, String deployEnv, String deployUrl) {
  withCredentials([usernamePassword(credentialsId: 'github-pat-6sensehq', usernameVariable: 'GH_USER', passwordVariable: 'GITHUB_PAT')]) {
    withEnv(["TOKEN=${GITHUB_PAT}"]) {
      sh """
        curl -s -X POST \\
          -H 'Authorization: token $TOKEN' \\
          -H 'Accept: application/vnd.github+json' \\
          https://api.github.com/repos/${repo}/deployments/${deploymentId}/statuses \\
          -d '{
            "state": "${status}",
            "log_url": "${logUrl}",
            "description": "Deployment ${status}",
            "environment": "${deployEnv}",
            "environment_url": "${deployUrl}"
          }'
      """
    }
  }
}

def waitForFactory(int maxAttempts = 30, int sleepSeconds = 5) {
  def deployUrl = env.DEPLOY_URL?.trim()
  if (!deployUrl) {
    return
  }

  def healthUrl = deployUrl.replaceAll(/\/$/, '') + '/healthz'
  echo "Waiting for factory at ${healthUrl}..."

  for (int attempt = 1; attempt <= maxAttempts; attempt++) {
    def httpCode = sh(
      script: """
        curl -sS -o /dev/null -w '%{http_code}' --connect-timeout 5 --max-time 15 \\
          '${healthUrl}' 2>/dev/null || echo 000
      """,
      returnStdout: true
    ).trim().take(3)

    if (httpCode == '200') {
      echo "Factory ready (HTTP ${httpCode}) after attempt ${attempt}"
      return
    }

    echo "Factory not ready yet (HTTP ${httpCode}), attempt ${attempt}/${maxAttempts}; sleeping ${sleepSeconds}s"
    sleep time: sleepSeconds, unit: 'SECONDS'
  }

  error("Factory did not answer ${healthUrl}. Point the HTTPS proxy for ${deployUrl} at 127.0.0.1:${env.FACTORY_HOST_PORT} on the VPS.")
}
