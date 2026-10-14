# src/sbcl/bridge.lisp
# RF-LP-29..40: SBCL (Common Lisp 2.4 LTS) bridge for polyrepl.

(defpackage polyrepl-bridge
  (:use :cl))
(in-package :polyrepl-bridge)

(defconstant +sentinel-prefix+ "LISPREPL")
(defvar *agent-state* (make-hash-table :test #'equal))

(defun safe-eval (expr)
  (handler-case
      (let ((result (eval (read-from-string expr))))
        (values (format nil "~A" result) nil))
    (error (c) (values nil (format nil "~A" c)))))

(defun emit (nonce kind payload)
  (format t "<<~A:~A:~A:~A>>~%" +sentinel-prefix+ nonce kind payload)
  (force-output t))

(defun read-line-or-nil ()
  (read-line *standard-input* nil nil))

(defun load-helpers ()
  (let* ((script-dir (or *load-truename* *default-pathname-defaults*))
         (helper-path (make-pathname :defaults script-dir :name "helpers" :type "lisp")))
    (when (probe-file helper-path)
      (load helper-path)
      (format t "~&polyrepl-bridge: loaded helpers from ~A~%" helper-path))))

(defun prelude-loop ()
  (loop for line = (read-line-or-nil)
        while (and line (not (search "polyrepl-prelude-end" line :test #'string=)))
        count line into n
        finally (return n)))

(defun main ()
  (let ((*read-default-float-format* 'double-float))
    (load-helpers)
    (prelude-loop)
    (loop
      (let* ((raw (read-line-or-nil)))
        (when raw
          (let* ((parts (uiop:split-string raw :separator " " :limit 2)))
            (declare (ignore-errors (ignorable)))
            (multiple-value-bind (result err)
                (safe-eval (or (second parts) ""))
              (if err
                  (emit (first parts) "ERR" err)
                  (emit (first parts) "OK" result)))))))))

(main)
