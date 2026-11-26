// Declarative pipeline. Jenkins reads this file from the repo and runs it stage by stage.
// Compare with .github/workflows/ci.yml: it does the same job in GitHub Actions.
pipeline {
  // `agent any` = run on any available Jenkins machine. Here that is the Jenkins container itself,
  // which has Node and the Docker CLI installed (see ci-pipeline/jenkins/Dockerfile).
  agent any

  // Parameters show up as a "Build with Parameters" form in the Jenkins UI.
  parameters {
    booleanParam(name: 'DEPLOY', defaultValue: true, description: 'Run the Deploy stage (starts the container on localhost:4001)')
  }

  options {
    timestamps()                     // prefix every log line with the time
    timeout(time: 10, unit: 'MINUTES') // kill hung builds
    disableConcurrentBuilds()        // two deploys at once would fight over the same port
  }

  environment {
    IMAGE = 'book-graph'
    HOST_PORT = '4001'
  }

  stages {
    stage('Install') {
      steps {
        sh 'node --version && npm --version'
        sh 'npm ci'                  // exact versions from package-lock.json: reproducible installs
      }
    }

    // Independent checks can run side by side.
    stage('Verify') {
      parallel {
        stage('Typecheck') { steps { sh 'npm run typecheck' } }
        stage('Test')      { steps { sh 'npm run test:ci' } }
      }
    }

    stage('Build image') {
      steps {
        // Tag with the build number so every build is traceable, and with `latest` for convenience.
        sh 'docker build -t $IMAGE:$BUILD_NUMBER -t $IMAGE:latest .'
      }
    }

    stage('Deploy') {
      when { expression { params.DEPLOY } }
      steps {
        // The "server" is your own machine: the Jenkins container talks to the host's Docker
        // through the mounted socket, so this starts a sibling container next to Jenkins.
        sh '''
          docker rm -f $IMAGE || true
          docker run -d --name $IMAGE -p $HOST_PORT:4000 -v book-graph-data:/data $IMAGE:$BUILD_NUMBER
        '''
      }
    }

    stage('Smoke test') {
      when { expression { params.DEPLOY } }
      steps {
        // A deploy is only "done" when the thing answers. Retry while it boots.
        sh '''
          for i in $(seq 1 15); do
            curl -sf http://host.docker.internal:$HOST_PORT/health && exit 0
            sleep 1
          done
          echo "service did not become healthy"; docker logs $IMAGE; exit 1
        '''
      }
    }
  }

  // `post` runs after the stages, whatever happened.
  post {
    always  { junit allowEmptyResults: true, testResults: 'junit.xml' }  // test results tab + trend graph
    success { echo "Deployed build #${env.BUILD_NUMBER}: http://localhost:${env.HOST_PORT}" }
    failure { echo 'Build failed: open the stage that is red and read its log.' }
  }
}
